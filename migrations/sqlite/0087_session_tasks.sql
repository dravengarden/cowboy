ALTER TABLE subagent_turns ADD COLUMN delivery_worker_epoch TEXT;
ALTER TABLE subagent_turns ADD COLUMN delivery_turn_id TEXT;
ALTER TABLE subagent_turns ADD COLUMN delivery_cmid TEXT;
ALTER TABLE subagent_turns ADD COLUMN cancel_operation_id TEXT;
ALTER TABLE subagent_turns ADD COLUMN cancel_requested_at_ms INTEGER;
ALTER TABLE subagent_turns ADD COLUMN cancel_state TEXT CHECK (cancel_state IN (
    'requested', 'queued', 'accepted', 'not_delivered', 'stale', 'failed', 'settled'
));
ALTER TABLE subagent_turns ADD COLUMN cancel_error TEXT;

CREATE TABLE session_worker_task_observations (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    worker_incarnation TEXT NOT NULL,
    source_kind TEXT NOT NULL,
    owner_acp_session_id TEXT NOT NULL,
    source_rev INTEGER NOT NULL,
    clear_generation INTEGER NOT NULL,
    observations_json TEXT NOT NULL,
    worker_exited BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (session_id, worker_incarnation, source_kind, owner_acp_session_id)
);
