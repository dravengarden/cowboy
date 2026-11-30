-- HTML widget objects are reclaimed as soon as their last version row goes
-- (docs/widget-html.md §12.2): a write that drops versions, and Clear, look
-- up whether any row still names each dropped object by its digest.
CREATE INDEX IF NOT EXISTS session_widget_html_versions_sha256
    ON session_widget_html_versions (html_sha256);
