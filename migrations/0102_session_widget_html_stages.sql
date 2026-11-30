-- Staged HTML widget uploads (docs/widget-html.md §9.2): the agent sends a
-- large document's bytes itself, in ordered chunks, through its session's
-- authenticated gateway (`widgets.html_stage`), seals the upload with the
-- digest and size it expects, and publishes it by id. A row is bound to its
-- session, the worker grant that began it and the transcript generation it
-- began under; it expires after a short TTL, Clear deletes the session's
-- rows, and a publish consumes its row in the widget write's transaction.
-- `sha256` is NULL until the upload is sealed. Older Controllers ignore it.
CREATE TABLE IF NOT EXISTS session_widget_html_stages (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    staged_id TEXT NOT NULL,
    grant_id TEXT NOT NULL,
    generation BIGINT NOT NULL,
    bytes BIGINT NOT NULL,
    content BYTEA NOT NULL,
    sha256 TEXT,
    created_at_ms BIGINT NOT NULL,
    expires_at_ms BIGINT NOT NULL,
    PRIMARY KEY (session_id, staged_id)
);
CREATE INDEX IF NOT EXISTS session_widget_html_stages_expiry
    ON session_widget_html_stages (expires_at_ms);
