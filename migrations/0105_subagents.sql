-- Stage 2 (M3): Complete Antigravity Subagents
-- Additive tables: subagent_definitions, subagent_sessions, subagent_turns, subagent_notices.
-- All foreign keys to sessions use ON DELETE CASCADE to preserve rollback
-- compatibility; hard-delete safety is enforced in retention purge SQL.

CREATE TABLE subagent_definitions (
    parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    system_prompt TEXT NOT NULL,
    enable_write_tools BOOLEAN NOT NULL DEFAULT FALSE,
    enable_mcp_tools BOOLEAN NOT NULL DEFAULT FALSE,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    PRIMARY KEY (parent_session_id, name)
);

CREATE TABLE subagent_sessions (
    subagent_id TEXT PRIMARY KEY,
    parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    child_session_id TEXT NOT NULL UNIQUE,
    operation_id TEXT NOT NULL,
    args_hash TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    provider_account_id TEXT NOT NULL,
    runtime_machine_id TEXT NOT NULL,
    target_machine_id TEXT NOT NULL,
    type_name TEXT NOT NULL,
    role TEXT NOT NULL,
    workspace_mode TEXT NOT NULL CHECK (workspace_mode IN ('share', 'branch')),
    workspace_path TEXT NOT NULL DEFAULT '',
    branch_name TEXT,
    model TEXT,
    enable_write_tools BOOLEAN NOT NULL DEFAULT FALSE,
    enable_mcp_tools BOOLEAN NOT NULL DEFAULT FALSE,
    state TEXT NOT NULL CHECK (state IN (
        'starting', 'running', 'idle', 'stopping', 'failed', 'killed'
    )),
    cleanup_state TEXT NOT NULL CHECK (cleanup_state IN ('unconfirmed', 'confirmed')),
    turn_count BIGINT NOT NULL DEFAULT 1,
    active_turn_seq BIGINT NOT NULL DEFAULT 1,
    snapshot_revision BIGINT NOT NULL DEFAULT 0,
    last_report TEXT,
    last_error TEXT,
    clear_generation BIGINT NOT NULL DEFAULT 0,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    killed_at_ms BIGINT,
    UNIQUE (parent_session_id, operation_id)
);

CREATE INDEX subagent_sessions_parent_state_idx
    ON subagent_sessions (parent_session_id, state, created_at_ms DESC);

CREATE INDEX subagent_sessions_runtime_machine_state_idx
    ON subagent_sessions (runtime_machine_id, state)
    WHERE state <> 'killed' OR cleanup_state <> 'confirmed';

CREATE INDEX subagent_sessions_account_active_idx
    ON subagent_sessions (provider_account_id)
    WHERE state <> 'killed' OR cleanup_state <> 'confirmed';

CREATE TABLE subagent_turns (
    subagent_id TEXT NOT NULL REFERENCES subagent_sessions(subagent_id) ON DELETE CASCADE,
    turn_seq BIGINT NOT NULL,
    operation_id TEXT NOT NULL,
    args_hash TEXT NOT NULL,
    prompt_preview TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN (
        'starting', 'running', 'completed', 'stopped', 'failed'
    )),
    report TEXT,
    error TEXT,
    created_at_ms BIGINT NOT NULL,
    finished_at_ms BIGINT,
    PRIMARY KEY (subagent_id, turn_seq),
    UNIQUE (subagent_id, operation_id)
);

CREATE TABLE subagent_notices (
    completion_id TEXT PRIMARY KEY,
    subagent_id TEXT NOT NULL,
    turn_seq BIGINT NOT NULL,
    parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    clear_generation BIGINT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('enqueued', 'accepted', 'consumed', 'unknown')),
    dispatch_started_at_ms BIGINT,
    dispatch_command_id TEXT,
    dispatch_worker_epoch TEXT,
    echo_seq BIGINT,
    reason TEXT,
    last_undelivered_key TEXT,
    notice_text TEXT NOT NULL,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    FOREIGN KEY (subagent_id, turn_seq) REFERENCES subagent_turns(subagent_id, turn_seq) ON DELETE CASCADE
);

CREATE INDEX subagent_notices_parent_idx
    ON subagent_notices (parent_session_id, updated_at_ms DESC);

CREATE INDEX subagent_notices_subagent_turn_idx
    ON subagent_notices (subagent_id, turn_seq)
    WHERE state = 'enqueued';

CREATE INDEX subagent_notices_unsettled_idx
    ON subagent_notices (created_at_ms ASC, completion_id ASC)
    WHERE state IN ('enqueued', 'accepted')
       OR (state = 'unknown' AND reason IN ('worker_stopped', 'turn_unconfirmed') AND echo_seq IS NOT NULL);

CREATE INDEX events_subagent_notice_echo_idx
    ON events (session_id, (payload ->> 'cmid'))
    WHERE payload ->> 'cmid' LIKE 'subagent-notice:%'
      AND payload ->> 'kind' = 'update'
      AND payload #>> '{update,sessionUpdate}' = 'user_message_chunk';
