//! Authoritative widget documents (docs/widgets.md §6.3). Validation and the
//! transcript projection live with the Agent API writer; this module only
//! stores, compares revisions and tombstones.
use super::{StorageBackend, Store};

pub mod clears;
pub mod html_stages;
pub mod html_versions;
pub mod interactions;
pub mod order;
use anyhow::Result;
use html_stages::{StagedClaim, consume_stage};
use html_versions::{HtmlBound, HtmlVersionWrite, record_html_version};
use order::OrderedWidgetWrite;
use serde_json::Value;

/// Open (not closed) widgets a session may hold at once.
pub const OPEN_WIDGETS_PER_SESSION: i64 = 200;
/// Widgets a session may hold in total, closed included.
pub const WIDGETS_PER_SESSION: i64 = 500;

#[derive(Debug, Clone, PartialEq)]
pub struct StoredWidget {
    pub widget_id: String,
    pub handle: String,
    pub revision: i64,
    pub state_version: i64,
    pub closed: bool,
    pub document: Value,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, PartialEq)]
pub enum PublishOutcome {
    Committed(StoredWidget),
    Exists(StoredWidget),
    Limit,
    /// The write would exceed a stored HTML bound.
    HtmlLimit(HtmlBound),
    /// The transcript was cleared after the write was admitted.
    Cleared,
    /// An artifact the document references could not be stored; nothing
    /// was committed.
    Unstored,
    /// The staged upload the write claimed is gone (expired, aborted,
    /// consumed, cleared, or another worker's); nothing was committed.
    StagedGone,
}

/// What a widget write stores besides its document.
#[derive(Default)]
pub struct WriteExtras<'a> {
    /// A new `html_app` version, written in the same transaction.
    pub html: Option<&'a HtmlVersionWrite>,
    /// The staged upload the write's source came from, consumed in the same
    /// transaction (whether or not it adds a version).
    pub staged: Option<&'a StagedClaim>,
    /// Runs once, inside the transaction, after every predicate the write
    /// depends on passed and before commit: installs the artifacts (images)
    /// the document references, so a refused write installs nothing. An
    /// error rolls the write back as [`PublishOutcome::Unstored`] /
    /// [`UpdateOutcome::Unstored`]. When the commit itself fails afterwards,
    /// what it installed is unreferenced and the collector removes it after
    /// its grace period.
    pub before_commit: Option<&'a mut (dyn FnMut() -> Result<()> + Send)>,
}

/// What an update changes; validation happened before.
#[derive(Debug)]
pub enum WidgetWrite {
    Document(Value),
    Close(Option<String>),
}

#[derive(Debug, PartialEq)]
pub enum UpdateOutcome {
    Committed(StoredWidget),
    Conflict(i64),
    Unknown,
    Closed,
    /// The write would exceed a stored HTML bound.
    HtmlLimit(HtmlBound),
    /// The transcript was cleared after the write was admitted.
    Cleared,
    /// An artifact the document references could not be stored; nothing
    /// was committed.
    Unstored,
    /// The staged upload the write claimed is gone (expired, aborted,
    /// consumed, cleared, or another worker's); nothing was committed.
    StagedGone,
}

pub(super) type Row = (String, String, i64, i64, bool, String, i64, i64);

pub(super) fn widget(row: Row) -> Result<StoredWidget> {
    let (
        widget_id,
        handle,
        revision,
        state_version,
        closed,
        document,
        created_at_ms,
        updated_at_ms,
    ) = row;
    Ok(StoredWidget {
        widget_id,
        handle,
        revision,
        state_version,
        closed,
        document: serde_json::from_str(&document)?,
        created_at_ms,
        updated_at_ms,
    })
}

pub(super) const COLUMNS: &str =
    "widget_id, handle, revision, state_version, closed, document, created_at_ms, updated_at_ms";

/// Inside a widget write's transaction: take the session row and then its
/// generation row (the lock order Clear follows) and compare the generation
/// with the one the write was admitted under. `Some(Err)` when the session
/// is gone, `Some(Ok(()))` when a Clear committed since admission (the write
/// is `cleared`), `None` to go on.
macro_rules! lock_admitted {
    ($tx:expr, $lock:expr, $session:expr, $admitted:expr) => {{
        if sqlx::query($lock)
            .bind($session)
            .fetch_optional(&mut *$tx)
            .await?
            .is_none()
        {
            Some(Err(anyhow::anyhow!("session {} does not exist", $session)))
        } else {
            let (generation,): (i64,) =
                sqlx::query_as($crate::store::session_widgets::clears::LOCK_GENERATION)
                    .bind($session)
                    .fetch_one(&mut *$tx)
                    .await?;
            (generation != $admitted).then_some(Ok(()))
        }
    }};
}
pub(in crate::store) use lock_admitted;

/// Why a write's extras refused it inside its transaction.
enum ExtrasRefusal {
    StagedGone,
    Html(HtmlBound),
}

impl From<ExtrasRefusal> for PublishOutcome {
    fn from(refusal: ExtrasRefusal) -> Self {
        match refusal {
            ExtrasRefusal::StagedGone => Self::StagedGone,
            ExtrasRefusal::Html(bound) => Self::HtmlLimit(bound),
        }
    }
}

impl From<ExtrasRefusal> for UpdateOutcome {
    fn from(refusal: ExtrasRefusal) -> Self {
        match refusal {
            ExtrasRefusal::StagedGone => Self::StagedGone,
            ExtrasRefusal::Html(bound) => Self::HtmlLimit(bound),
        }
    }
}

/// Inside a widget write's transaction, after its generation check: consume
/// the staged upload it claims, then record its new version. The refusal
/// when the upload is gone or a stored-bytes bound would be exceeded.
macro_rules! write_extras {
    ($tx:expr, $session:expr, $admitted:expr, $widget:expr, $revision:expr, $staged:expr, $html:expr, $now:expr, $total:expr) => {{
        if let Some(claim) = $staged
            && !consume_stage!($tx, $session, $admitted, claim)
        {
            Some(ExtrasRefusal::StagedGone)
        } else if let Some(version) = $html {
            record_html_version!($tx, $session, $widget, $revision, version, $now, $total)
                .map(ExtrasRefusal::Html)
        } else {
            None
        }
    }};
}

impl Store {
    /// A live (not cleared) widget of the session.
    pub async fn session_widget(
        &self,
        session_id: &str,
        widget_id: &str,
    ) -> Result<Option<StoredWidget>> {
        let sql = format!(
            "SELECT {COLUMNS} FROM session_widgets WHERE session_id = $1 AND widget_id = $2 AND cleared = FALSE"
        );
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, Row>(&sql)
                    .bind(session_id)
                    .bind(widget_id)
                    .fetch_optional(&$db.pool)
                    .await?
            };
        }
        let row = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        row.map(widget).transpose()
    }

    /// Live widgets of the session ordered by `widget_id` after `after`.
    pub async fn session_widgets(
        &self,
        session_id: &str,
        after: Option<&str>,
        include_closed: bool,
        limit: i64,
    ) -> Result<Vec<StoredWidget>> {
        let sql = format!(
            "SELECT {COLUMNS} FROM session_widgets WHERE session_id = $1 AND cleared = FALSE \
             AND ($2 IS NULL OR widget_id > $2) AND ($3 OR closed = FALSE) ORDER BY widget_id LIMIT $4"
        );
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, Row>(&sql)
                    .bind(session_id)
                    .bind(after)
                    .bind(include_closed)
                    .bind(limit)
                    .fetch_all(&$db.pool)
                    .await?
            };
        }
        let rows = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        rows.into_iter().map(widget).collect()
    }

    /// Insert revision 1 of a widget, or report the existing one: the one
    /// publish path. Every predicate a refusal depends on (the transcript
    /// generation `write` was admitted under, an existing or tombstoned id,
    /// the open and total caps, the stored HTML bounds) is decided inside the
    /// transaction, and an `html` version's bytes are written there too, so
    /// a refused write leaves nothing behind.
    pub async fn publish_session_widget(
        &self,
        write: &OrderedWidgetWrite,
        widget_id: &str,
        document: &Value,
        now_ms: i64,
        extras: WriteExtras<'_>,
    ) -> Result<PublishOutcome> {
        let WriteExtras {
            html,
            staged,
            mut before_commit,
        } = extras;
        let session_id = write.session_id();
        let admitted = write.generation();
        let encoded = serde_json::to_string(document)?;
        let select = format!(
            "SELECT {COLUMNS} FROM session_widgets WHERE session_id = $1 AND widget_id = $2"
        );
        macro_rules! publish { ($db:expr, $begin:expr, $lock:expr, $total:expr) => {{
            let mut tx = $db.pool.begin().await?;
            sqlx::query($begin).execute(&mut *tx).await?;
            if let Some(refused) = lock_admitted!(tx, $lock, session_id, admitted) {
                tx.rollback().await?;
                return refused.map(|()| PublishOutcome::Cleared);
            }
            if let Some(row) = sqlx::query_as::<_, Row>(&select).bind(session_id).bind(widget_id).fetch_optional(&mut *tx).await? {
                tx.rollback().await?;
                return Ok(PublishOutcome::Exists(widget(row)?));
            }
            let (total, open): (i64, i64) = sqlx::query_as(
                "SELECT COUNT(*), COALESCE(SUM(CASE WHEN closed = FALSE AND cleared = FALSE THEN 1 ELSE 0 END), 0) \
                 FROM session_widgets WHERE session_id = $1",
            )
            .bind(session_id).fetch_one(&mut *tx).await?;
            if total >= WIDGETS_PER_SESSION || open >= OPEN_WIDGETS_PER_SESSION {
                tx.rollback().await?;
                return Ok(PublishOutcome::Limit);
            }
            let handle = format!("w{}", total + 1);
            sqlx::query(
                "INSERT INTO session_widgets (session_id, widget_id, handle, revision, state_version, closed, cleared, document, created_at_ms, updated_at_ms) \
                 VALUES ($1, $2, $3, 1, 1, FALSE, FALSE, $4, $5, $5)",
            )
            .bind(session_id).bind(widget_id).bind(&handle).bind(&encoded).bind(now_ms)
            .execute(&mut *tx).await?;
            if let Some(refused) = write_extras!(tx, session_id, admitted, widget_id, 1_i64, staged, html, now_ms, $total) {
                tx.rollback().await?;
                return Ok(refused.into());
            }
            if let Some(install) = before_commit.as_mut()
                && let Err(error) = install()
            {
                tracing::warn!(%session_id, %error, "widget artifacts not stored");
                tx.rollback().await?;
                return Ok(PublishOutcome::Unstored);
            }
            tx.commit().await?;
            handle
        }}; }
        let handle = match &self.backend {
            StorageBackend::Postgres(db) => {
                publish!(
                    db,
                    BEGIN_WRITE_PG,
                    LOCK_SESSION_PG,
                    html_versions::LOCK_HTML_TOTAL_PG
                )
            }
            StorageBackend::Sqlite(db) => publish!(
                db,
                BEGIN_WRITE_SQLITE,
                LOCK_SESSION_SQLITE,
                html_versions::LOCK_HTML_TOTAL_SQLITE
            ),
        };
        Ok(PublishOutcome::Committed(StoredWidget {
            widget_id: widget_id.to_owned(),
            handle,
            revision: 1,
            state_version: 1,
            closed: false,
            document: document.clone(),
            created_at_ms: now_ms,
            updated_at_ms: now_ms,
        }))
    }

    /// Compare-and-swap on the document revision of a live widget: the one
    /// update path. Like [`Self::publish_session_widget`] it checks the
    /// admitted generation and decides every refusal (live, open, expected
    /// revision, stored HTML bounds) in the transaction that writes a new
    /// version's bytes.
    pub async fn update_session_widget(
        &self,
        write: &OrderedWidgetWrite,
        widget_id: &str,
        expected_revision: i64,
        change: WidgetWrite,
        now_ms: i64,
        extras: WriteExtras<'_>,
    ) -> Result<UpdateOutcome> {
        let WriteExtras {
            html,
            staged,
            mut before_commit,
        } = extras;
        let session_id = write.session_id();
        let admitted = write.generation();
        let Some(current) = self.session_widget(session_id, widget_id).await? else {
            // A widget a Clear since admission tombstoned is `cleared`.
            return Ok(
                if self.session_widget_generation(session_id).await? == admitted {
                    UpdateOutcome::Unknown
                } else {
                    UpdateOutcome::Cleared
                },
            );
        };
        if current.closed {
            return Ok(UpdateOutcome::Closed);
        }
        if current.revision != expected_revision {
            return Ok(UpdateOutcome::Conflict(current.revision));
        }
        let (document, closed, revision) = match change {
            WidgetWrite::Document(document) => (document, false, current.revision + 1),
            WidgetWrite::Close(summary) => {
                let mut document = current.document.clone();
                if let Some(summary) = summary {
                    document["summary"] = Value::String(summary);
                }
                (document, true, current.revision)
            }
        };
        let encoded = serde_json::to_string(&document)?;
        // A close never changes the document's source.
        let html = html.filter(|_| !closed);
        let staged = staged.filter(|_| !closed);
        macro_rules! update { ($db:expr, $begin:expr, $lock:expr, $total:expr) => {{
            let mut tx = $db.pool.begin().await?;
            sqlx::query($begin).execute(&mut *tx).await?;
            if let Some(refused) = lock_admitted!(tx, $lock, session_id, admitted) {
                tx.rollback().await?;
                return refused.map(|()| UpdateOutcome::Cleared);
            }
            let affected = sqlx::query(
                "UPDATE session_widgets SET document = $1, revision = $2, state_version = state_version + 1, closed = $3, updated_at_ms = $4 \
                 WHERE session_id = $5 AND widget_id = $6 AND revision = $7 AND closed = FALSE AND cleared = FALSE",
            )
            .bind(&encoded).bind(revision).bind(closed).bind(now_ms)
            .bind(session_id).bind(widget_id).bind(expected_revision)
            .execute(&mut *tx).await?.rows_affected();
            if affected == 1
                && let Some(refused) = write_extras!(tx, session_id, admitted, widget_id, revision, staged, html, now_ms, $total)
            {
                tx.rollback().await?;
                return Ok(refused.into());
            }
            if affected == 1
                && let Some(install) = before_commit.as_mut()
                && let Err(error) = install()
            {
                tracing::warn!(%session_id, %error, "widget artifacts not stored");
                tx.rollback().await?;
                return Ok(UpdateOutcome::Unstored);
            }
            tx.commit().await?;
            affected
        }}; }
        let affected = match &self.backend {
            StorageBackend::Postgres(db) => {
                update!(
                    db,
                    BEGIN_WRITE_PG,
                    LOCK_SESSION_PG,
                    html_versions::LOCK_HTML_TOTAL_PG
                )
            }
            StorageBackend::Sqlite(db) => update!(
                db,
                BEGIN_WRITE_SQLITE,
                LOCK_SESSION_SQLITE,
                html_versions::LOCK_HTML_TOTAL_SQLITE
            ),
        };
        if affected != 1 {
            // A concurrent write won; report what is there now.
            return Ok(match self.session_widget(session_id, widget_id).await? {
                None => UpdateOutcome::Unknown,
                Some(widget) if widget.closed => UpdateOutcome::Closed,
                Some(widget) => UpdateOutcome::Conflict(widget.revision),
            });
        }
        Ok(UpdateOutcome::Committed(StoredWidget {
            revision,
            state_version: current.state_version + 1,
            closed,
            document,
            updated_at_ms: now_ms,
            ..current
        }))
    }
}

/// The first statement of a widget write that may record HTML. On
/// PostgreSQL it pins READ COMMITTED whatever the role's or database's
/// default isolation: the Controller-wide byte sum, taken after the advisory
/// lock, must see every writer that committed before the lock was granted,
/// which a REPEATABLE READ snapshot taken earlier in the transaction would
/// not (docs/widget-html.md §12.2).
const BEGIN_WRITE_PG: &str = "SET TRANSACTION ISOLATION LEVEL READ COMMITTED";
/// Reserves the SQLite writer before the first SELECT: upgrading a deferred
/// read transaction fails at once with `SQLITE_BUSY` when another writer
/// commits first, instead of honoring `busy_timeout`. It changes no rows.
const BEGIN_WRITE_SQLITE: &str = "UPDATE session_widgets SET revision = revision WHERE FALSE";

/// Every widget write takes the session row first (in a mode that conflicts
/// with Clear's `FOR UPDATE`), then the generation row, then widget rows:
/// the order Clear follows, so the two never wait on each other in a cycle.
pub(super) const LOCK_SESSION_PG: &str = "SELECT 1 FROM sessions WHERE id = $1 FOR KEY SHARE";
/// SQLite has one writer, reserved by the first statement; this only checks
/// that the session exists.
pub(super) const LOCK_SESSION_SQLITE: &str = "SELECT 1 FROM sessions WHERE id = $1";

/// Clearing a transcript drops its anchors (leaving the backfill sentinel) and
/// tombstones its widgets, which are never published or updated again
/// (docs/widgets.md §6.3). Runs inside the Clear transaction.
pub(super) async fn clear_transcript_projections_pg(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    session_id: &str,
) -> Result<()> {
    use anyhow::Context as _;
    // First, so a publish holding the generation row commits before the
    // tombstone below reads the widgets.
    sqlx::query(clears::BUMP_GENERATION)
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("advance widget generation for {session_id}"))?;
    sqlx::query("DELETE FROM transcript_anchors WHERE session_id = $1")
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("DELETE transcript anchors for {session_id}"))?;
    sqlx::query(
        "INSERT INTO transcript_anchors(session_id, anchor_key, seq, created_at_ms) VALUES ($1, $2, 0, $3)",
    )
    .bind(session_id)
    .bind(crate::transcript_anchors::BACKFILL_SENTINEL)
    .bind(chrono::Utc::now().timestamp_millis())
    .execute(&mut **tx)
    .await
    .with_context(|| format!("INSERT anchor sentinel for {session_id}"))?;
    sqlx::query("UPDATE session_widgets SET cleared = TRUE WHERE session_id = $1")
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("tombstone widgets for {session_id}"))?;
    sqlx::query("DELETE FROM session_widget_html_versions WHERE session_id = $1")
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("drop widget HTML versions for {session_id}"))?;
    sqlx::query(html_stages::CLEAR_CHUNKS)
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("drop staged widget HTML chunks for {session_id}"))?;
    sqlx::query(html_stages::CLEAR)
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("drop staged widget HTML for {session_id}"))?;
    Ok(())
}

pub(super) async fn clear_transcript_projections_sqlite(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    session_id: &str,
) -> Result<()> {
    use anyhow::Context as _;
    sqlx::query(clears::BUMP_GENERATION)
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("advance SQLite widget generation for {session_id}"))?;
    sqlx::query("DELETE FROM transcript_anchors WHERE session_id = ?1")
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("DELETE SQLite transcript anchors for {session_id}"))?;
    sqlx::query(
        "INSERT INTO transcript_anchors(session_id, anchor_key, seq, created_at_ms) VALUES (?1, ?2, 0, ?3)",
    )
    .bind(session_id)
    .bind(crate::transcript_anchors::BACKFILL_SENTINEL)
    .bind(chrono::Utc::now().timestamp_millis())
    .execute(&mut **tx)
    .await
    .with_context(|| format!("INSERT SQLite anchor sentinel for {session_id}"))?;
    sqlx::query("UPDATE session_widgets SET cleared = TRUE WHERE session_id = ?1")
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("tombstone SQLite widgets for {session_id}"))?;
    sqlx::query("DELETE FROM session_widget_html_versions WHERE session_id = ?1")
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("drop SQLite widget HTML versions for {session_id}"))?;
    sqlx::query(html_stages::CLEAR_CHUNKS)
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("drop SQLite staged widget HTML chunks for {session_id}"))?;
    sqlx::query(html_stages::CLEAR)
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("drop SQLite staged widget HTML for {session_id}"))?;
    Ok(())
}

/// The artifact references of live (not cleared) widget documents, parsed
/// in Rust for the collector (docs/widget-html.md §12.2). Documents are
/// TEXT; a database JSON cast would refuse valid JSON such as an escaped NUL
/// in opaque app props and fail every sweep. A row that does not parse (none
/// should: every write is validated) is scanned as text, so it still roots
/// what it names.
macro_rules! collect_live_widget_references {
    ($pool:expr, $referenced:expr) => {{
        use futures::TryStreamExt as _;
        let mut rows = sqlx::query_as::<_, (String,)>(
            "SELECT document FROM session_widgets WHERE cleared = FALSE",
        )
        .fetch($pool);
        while let Some((document,)) = rows.try_next().await? {
            collect_document_references(&document, $referenced);
        }
        Ok(())
    }};
}

fn collect_document_references(document: &str, referenced: &mut std::collections::HashSet<String>) {
    if let Ok(value) = serde_json::from_str::<Value>(document) {
        crate::artifacts::collect_references(&value, referenced);
        return;
    }
    const PREFIX: &str = "/api/artifacts/";
    let mut rest = document;
    while let Some(at) = rest.find(PREFIX) {
        let tail = &rest[at..];
        let end = tail[PREFIX.len()..]
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '.'))
            .map_or(tail.len(), |end| end + PREFIX.len());
        crate::artifacts::collect_references(&Value::String(tail[..end].to_owned()), referenced);
        rest = &tail[PREFIX.len()..];
    }
}

/// [`collect_live_widget_references!`] on PostgreSQL.
pub(in crate::store) async fn collect_live_widget_references_pg(
    pool: &sqlx::PgPool,
    referenced: &mut std::collections::HashSet<String>,
) -> Result<()> {
    collect_live_widget_references!(pool, referenced)
}

/// [`collect_live_widget_references!`] on SQLite.
pub(in crate::store) async fn collect_live_widget_references_sqlite(
    pool: &sqlx::SqlitePool,
    referenced: &mut std::collections::HashSet<String>,
) -> Result<()> {
    collect_live_widget_references!(pool, referenced)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    #[allow(clippy::too_many_lines)] // one walk through the widget lifecycle
    async fn publish_update_close_and_clear() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", directory.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        store
            .insert_session(&super::super::storage_contract_tests::session("s1"))
            .await
            .unwrap();
        let document = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"divider"}});
        let PublishOutcome::Committed(first) = store
            .publish_session_widget(
                &store.widget_write_now("s1").await.unwrap(),
                "a",
                &document,
                10,
                WriteExtras::default(),
            )
            .await
            .unwrap()
        else {
            panic!("not committed")
        };
        assert_eq!(
            (first.handle.as_str(), first.revision, first.state_version),
            ("w1", 1, 1)
        );
        assert!(matches!(
            store
                .publish_session_widget(
                    &store.widget_write_now("s1").await.unwrap(),
                    "a",
                    &document,
                    11,
                    WriteExtras::default()
                )
                .await
                .unwrap(),
            PublishOutcome::Exists(_)
        ));
        let next = json!({"schema":"cowboy.widget/1","title":"U","root":{"type":"divider"}});
        assert_eq!(
            store
                .update_session_widget(
                    &store.widget_write_now("s1").await.unwrap(),
                    "a",
                    7,
                    WidgetWrite::Document(next.clone()),
                    12,
                    WriteExtras::default()
                )
                .await
                .unwrap(),
            UpdateOutcome::Conflict(1)
        );
        let UpdateOutcome::Committed(updated) = store
            .update_session_widget(
                &store.widget_write_now("s1").await.unwrap(),
                "a",
                1,
                WidgetWrite::Document(next),
                12,
                WriteExtras::default(),
            )
            .await
            .unwrap()
        else {
            panic!("not committed")
        };
        assert_eq!((updated.revision, updated.state_version), (2, 2));
        let UpdateOutcome::Committed(closed) = store
            .update_session_widget(
                &store.widget_write_now("s1").await.unwrap(),
                "a",
                2,
                WidgetWrite::Close(Some("done".into())),
                13,
                WriteExtras::default(),
            )
            .await
            .unwrap()
        else {
            panic!("not committed")
        };
        assert!(closed.closed && closed.state_version == 3 && closed.document["summary"] == "done");
        assert_eq!(
            store
                .update_session_widget(
                    &store.widget_write_now("s1").await.unwrap(),
                    "a",
                    2,
                    WidgetWrite::Close(None),
                    14,
                    WriteExtras::default()
                )
                .await
                .unwrap(),
            UpdateOutcome::Closed
        );
        store.clear_events("s1", 0).await.unwrap();
        assert!(store.session_widget("s1", "a").await.unwrap().is_none());
        assert!(
            store
                .session_widgets("s1", None, true, 50)
                .await
                .unwrap()
                .is_empty()
        );
        let PublishOutcome::Committed(again) = store
            .publish_session_widget(
                &store.widget_write_now("s1").await.unwrap(),
                "b",
                &document,
                15,
                WriteExtras::default(),
            )
            .await
            .unwrap()
        else {
            panic!("not committed")
        };
        assert_eq!(again.handle, "w2", "handles are never reused after Clear");

        // Closed widgets must not consume page slots when include_closed is false.
        let _ = store
            .publish_session_widget(
                &store.widget_write_now("s1").await.unwrap(),
                "c",
                &document,
                16,
                WriteExtras::default(),
            )
            .await
            .unwrap();
        let _ = store
            .update_session_widget(
                &store.widget_write_now("s1").await.unwrap(),
                "b",
                1,
                WidgetWrite::Close(None),
                17,
                WriteExtras::default(),
            )
            .await
            .unwrap();
        let open_page = store.session_widgets("s1", None, false, 1).await.unwrap();
        assert_eq!(open_page.len(), 1);
        assert_eq!(open_page[0].widget_id, "c");
        let all_page = store.session_widgets("s1", None, true, 5).await.unwrap();
        assert_eq!(all_page.len(), 2);
    }
}
