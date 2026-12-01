-- Controller-owned Target Machine background commands and completion-notice
-- delivery ledger (docs/antigravity-d3-background-commands.md §5.2).
CREATE TABLE background_commands (
    command_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL,
    provider_account_id TEXT NOT NULL,
    target_machine_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    args_hash TEXT NOT NULL,
    clear_generation BIGINT NOT NULL,
    command_preview TEXT NOT NULL,
    cwd TEXT NOT NULL,
    state TEXT NOT NULL CHECK (
        state IN (
            'starting',
            'running',
            'stopping',
            'completed',
            'failed',
            'expired',
            'stopped',
            'interrupted'
        )
    ),
    cleanup_state TEXT NOT NULL CHECK (cleanup_state IN ('pending', 'confirmed', 'unconfirmed')),
    exit_code INTEGER,
    reason TEXT,
    output_preview TEXT,
    output_total_bytes BIGINT NOT NULL DEFAULT 0,
    output_truncated BOOLEAN NOT NULL DEFAULT FALSE,
    created_at_ms BIGINT NOT NULL,
    started_at_ms BIGINT,
    deadline_ms BIGINT NOT NULL,
    finished_at_ms BIGINT,
    updated_at_ms BIGINT NOT NULL,
    UNIQUE (session_id, operation_id)
);

CREATE INDEX background_commands_session_idx
    ON background_commands (session_id, created_at_ms DESC, command_id DESC);

CREATE INDEX background_commands_active_machine_idx
    ON background_commands (target_machine_id, state, cleanup_state)
    WHERE state IN ('starting', 'running', 'stopping') OR cleanup_state <> 'confirmed';

CREATE INDEX background_commands_account_active_idx
    ON background_commands (provider_account_id)
    WHERE state IN ('starting', 'running', 'stopping') OR cleanup_state <> 'confirmed';

CREATE INDEX background_commands_owner_active_idx
    ON background_commands (owner_user_id, created_at_ms)
    WHERE state IN ('starting', 'running', 'stopping');

CREATE TABLE background_command_notices (
    completion_id TEXT PRIMARY KEY,
    command_id TEXT NOT NULL UNIQUE REFERENCES background_commands(command_id) ON DELETE CASCADE,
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
    updated_at_ms BIGINT NOT NULL
);

CREATE INDEX background_command_notices_parent_idx
    ON background_command_notices (parent_session_id, updated_at_ms DESC);

CREATE INDEX background_command_notices_unsettled_idx
    ON background_command_notices (created_at_ms ASC, completion_id ASC)
    WHERE state IN ('enqueued', 'accepted')
       OR (state = 'unknown' AND reason IN ('worker_stopped', 'turn_unconfirmed') AND echo_seq IS NOT NULL);

CREATE INDEX events_bg_command_notice_echo_idx
    ON events (session_id, json_extract(payload, '$.cmid'))
    WHERE json_extract(payload, '$.cmid') LIKE 'bg-command-notice:%'
      AND json_extract(payload, '$.kind') = 'update'
      AND json_extract(payload, '$.update.sessionUpdate') = 'user_message_chunk';
