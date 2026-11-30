-- Transcript generations for widgets (docs/widget-html.md §12.2): Clear
-- increments a session's generation in its own transaction. Every widget
-- write, and every queueing of a widget-originated prompt, carries the
-- generation it was admitted under and is refused when a Clear committed
-- since. A session without a row is at generation 0. Interaction records keep
-- the generation they were recorded under, so a retry or startup recovery of
-- a prompt recorded before a Clear is never queued into the cleared
-- transcript; rows written before this column existed, or by an older
-- Controller, hold NULL and fall back to their widget's tombstone. Older
-- Controllers ignore both; their Clear leaves the generation unchanged.
CREATE TABLE IF NOT EXISTS session_widget_clears (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    generation BIGINT NOT NULL
);
ALTER TABLE session_widget_interactions ADD COLUMN IF NOT EXISTS generation BIGINT;
