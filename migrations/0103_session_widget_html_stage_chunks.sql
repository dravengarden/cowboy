-- Staged HTML upload chunks and begin receipts (docs/widget-html.md §9.2).
-- An append inserts its chunk as its own row keyed by its offset, so no
-- append ever reads or rewrites the bytes an upload already holds; seal and
-- publish assemble the rows in offset order. The upload row keeps its
-- metadata (owner, size, digest, expiry); its `content` column stays empty
-- from this release on. A begin receipt maps the operation that began an
-- upload to the immutable random id it issued, for the upload's lifetime,
-- so a retried begin answers that upload (or that it is gone) and never
-- creates a second one. Older Controllers ignore both tables.
CREATE TABLE IF NOT EXISTS session_widget_html_stage_chunks (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    staged_id TEXT NOT NULL,
    chunk_offset BIGINT NOT NULL,
    content BYTEA NOT NULL,
    PRIMARY KEY (session_id, staged_id, chunk_offset)
);
CREATE TABLE IF NOT EXISTS session_widget_html_stage_begins (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    operation_id TEXT NOT NULL,
    staged_id TEXT NOT NULL,
    grant_id TEXT NOT NULL,
    expires_at_ms BIGINT NOT NULL,
    PRIMARY KEY (session_id, operation_id)
);
CREATE INDEX IF NOT EXISTS session_widget_html_stage_begins_expiry
    ON session_widget_html_stage_begins (expires_at_ms);
