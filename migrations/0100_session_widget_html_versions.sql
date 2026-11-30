-- HTML widget versions (docs/widget-html.md §9.2, §12.2): one row per version
-- of an `html_app` widget, holding that version's source bytes (`html`) and,
-- once a design pack stamps it, its frame CSS (`frame_css`). A row belongs to
-- exactly one session's widget and nothing is shared across sessions or
-- widgets, so deleting a row (the retention bound, Clear, reconciliation of a
-- predecessor's Clear) frees its bytes in that same transaction. `bytes` and
-- `frame_css_bytes` are the lengths the per-session and Controller-wide
-- bounds sum; the byte columns come last so a scan of the metadata never reads
-- them. `revision` is the widget revision that published the version. A
-- widget retains at most 50 versions. Older Controllers ignore this table.
CREATE TABLE IF NOT EXISTS session_widget_html_versions (
    session_id TEXT NOT NULL,
    widget_id TEXT NOT NULL,
    version BIGINT NOT NULL,
    revision BIGINT NOT NULL,
    html_sha256 TEXT NOT NULL,
    bytes BIGINT NOT NULL,
    frame_css_bytes BIGINT NOT NULL,
    design_json TEXT,
    warnings_json TEXT,
    created_at_ms BIGINT NOT NULL,
    html BYTEA NOT NULL,
    frame_css BYTEA,
    PRIMARY KEY (session_id, widget_id, version),
    FOREIGN KEY (session_id, widget_id) REFERENCES session_widgets (session_id, widget_id) ON DELETE CASCADE
);
