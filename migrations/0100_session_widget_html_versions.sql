-- HTML widget versions (docs/widget-html.md §9.2): one row per version of an
-- `html_app` widget. The source bytes live in the content-addressed artifact
-- store as `<html_sha256>.html`, a name the public artifact route never
-- serves; these rows root them for the collector. `revision` is the widget
-- revision that published the version. A widget retains at most 50 versions
-- and Clear drops them with the widget. Older Controllers ignore this table.
CREATE TABLE IF NOT EXISTS session_widget_html_versions (
    session_id TEXT NOT NULL,
    widget_id TEXT NOT NULL,
    version BIGINT NOT NULL,
    revision BIGINT NOT NULL,
    html_sha256 TEXT NOT NULL,
    bytes BIGINT NOT NULL,
    design_json TEXT,
    warnings_json TEXT,
    created_at_ms BIGINT NOT NULL,
    PRIMARY KEY (session_id, widget_id, version),
    FOREIGN KEY (session_id, widget_id) REFERENCES session_widgets (session_id, widget_id) ON DELETE CASCADE
);
