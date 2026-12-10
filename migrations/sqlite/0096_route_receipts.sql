CREATE TABLE route_receipts (
    execution_id TEXT PRIMARY KEY,
    parent_session_id TEXT NOT NULL,
    execution_kind TEXT NOT NULL,
    receipt_json TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL
);
