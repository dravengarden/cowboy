CREATE TABLE session_active_spec (
    session_id TEXT PRIMARY KEY,
    active_spec_id TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
