-- Transcript generations for widgets (docs/widget-html.md §12.2): Clear
-- increments a session's generation in its own transaction, and a widget
-- publish admitted under an older generation is refused as `cleared` instead
-- of recreating a widget in the cleared transcript. A session without a row is
-- at generation 0. Older Controllers ignore this table; their Clear leaves the
-- generation unchanged, which only matters to writes admitted before it.
CREATE TABLE IF NOT EXISTS session_widget_clears (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    generation BIGINT NOT NULL
);
