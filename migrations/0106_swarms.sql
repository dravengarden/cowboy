-- Stage 3: Cowboy-Hosted Swarm
-- Additive tables: swarms, swarm_members, swarm_read_cursors, swarm_messages,
-- swarm_tasks, swarm_notices.
-- All foreign keys to sessions use ON DELETE CASCADE to preserve rollback
-- compatibility; hard-delete safety is enforced in retention purge SQL.

CREATE TABLE swarms (
    swarm_id TEXT PRIMARY KEY,
    coordinator_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL,
    provider_account_id TEXT NOT NULL,
    runtime_machine_id TEXT NOT NULL,
    target_machine_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL CHECK (state IN ('active', 'closing', 'closed')),
    write_fence BOOLEAN NOT NULL DEFAULT FALSE,
    plan_json TEXT NOT NULL DEFAULT '{}',
    next_message_seq BIGINT NOT NULL DEFAULT 0,
    coordinator_last_post_seq BIGINT NOT NULL DEFAULT 0,
    coordinator_wake_generation BIGINT NOT NULL DEFAULT 0,
    coordinator_last_wake_dispatched_at_ms BIGINT,
    total_wakeups BIGINT NOT NULL DEFAULT 0,
    max_total_wakeups BIGINT NOT NULL DEFAULT 200,
    max_turns_per_member BIGINT NOT NULL DEFAULT 30,
    budget_notified_at_ms BIGINT,
    budget_alert_override_used_at_ms BIGINT,
    last_all_mention_at_ms BIGINT,
    last_activity_at_ms BIGINT NOT NULL,
    last_stall_notified_seq BIGINT NOT NULL DEFAULT 0,
    clear_generation BIGINT NOT NULL DEFAULT 0,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    closed_at_ms BIGINT
);

CREATE UNIQUE INDEX swarms_active_coordinator_idx
    ON swarms (coordinator_session_id)
    WHERE state <> 'closed';

CREATE INDEX swarms_coordinator_history_idx
    ON swarms (coordinator_session_id, created_at_ms DESC);

CREATE TABLE swarm_members (
    member_id TEXT PRIMARY KEY,
    swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    session_id TEXT NOT NULL UNIQUE,
    owner_user_id TEXT NOT NULL,
    provider_account_id TEXT NOT NULL,
    runtime_machine_id TEXT NOT NULL,
    target_machine_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    shard_index INT NOT NULL DEFAULT 0,
    args_hash TEXT NOT NULL,
    spawned_by_id TEXT NOT NULL,
    spawned_by_name TEXT NOT NULL,
    depth SMALLINT NOT NULL CHECK (depth IN (1, 2)),
    workspace_mode TEXT NOT NULL CHECK (workspace_mode IN ('inherit', 'share', 'branch')),
    workspace_path TEXT NOT NULL DEFAULT '',
    branch_name TEXT,
    model TEXT,
    enable_write_tools BOOLEAN NOT NULL DEFAULT FALSE,
    enable_mcp_tools BOOLEAN NOT NULL DEFAULT FALSE,
    forked_from_participant_id TEXT,
    forked_from_session_id TEXT,
    forked_before_seq BIGINT,
    fork_mode TEXT,
    channels_json TEXT NOT NULL DEFAULT '["main"]',
    assignment_channel TEXT NOT NULL DEFAULT 'main',
    initial_prompt TEXT,
    state TEXT NOT NULL CHECK (state IN (
        'starting', 'working', 'waiting', 'stopping', 'failed', 'killed'
    )),
    cleanup_state TEXT NOT NULL CHECK (cleanup_state IN ('unconfirmed', 'confirmed')),
    held BOOLEAN NOT NULL DEFAULT FALSE,
    turn_count BIGINT NOT NULL DEFAULT 1,
    active_turn_seq BIGINT NOT NULL DEFAULT 1,
    turn_start_post_seq BIGINT NOT NULL DEFAULT 0,
    wake_generation BIGINT NOT NULL DEFAULT 0,
    last_post_seq BIGINT NOT NULL DEFAULT 0,
    last_post_at_ms BIGINT,
    last_wake_dispatched_at_ms BIGINT,
    budget_notified_at_ms BIGINT,
    clear_generation BIGINT NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    killed_at_ms BIGINT,
    UNIQUE (swarm_id, operation_id, shard_index)
);

CREATE UNIQUE INDEX swarm_members_active_name_idx
    ON swarm_members (swarm_id, name)
    WHERE NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed');

CREATE INDEX swarm_members_swarm_state_idx
    ON swarm_members (swarm_id, state, created_at_ms ASC);

CREATE INDEX swarm_members_runtime_machine_active_idx
    ON swarm_members (runtime_machine_id, state)
    WHERE NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed');

CREATE INDEX swarm_members_account_active_idx
    ON swarm_members (provider_account_id)
    WHERE NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed');

CREATE TABLE swarm_read_cursors (
    swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE,
    participant_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    last_read_seq BIGINT NOT NULL DEFAULT 0,
    delivered_seq BIGINT NOT NULL DEFAULT 0,
    pending_wake_seq BIGINT NOT NULL DEFAULT 0,
    updated_at_ms BIGINT NOT NULL,
    PRIMARY KEY (swarm_id, participant_id, channel)
);

CREATE INDEX swarm_read_cursors_undelivered_idx
    ON swarm_read_cursors (swarm_id, participant_id)
    WHERE pending_wake_seq > last_read_seq AND pending_wake_seq > delivered_seq;

CREATE TABLE swarm_messages (
    swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE,
    seq BIGINT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'main',
    sender_participant_id TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    sender_kind TEXT NOT NULL CHECK (sender_kind IN ('coordinator', 'worker', 'owner', 'system')),
    body TEXT NOT NULL,
    mentions_json TEXT NOT NULL DEFAULT '[]',
    screenshot_json TEXT,
    operation_id TEXT,
    created_at_ms BIGINT NOT NULL,
    PRIMARY KEY (swarm_id, seq)
);

CREATE UNIQUE INDEX swarm_messages_op_idx
    ON swarm_messages (swarm_id, sender_participant_id, operation_id)
    WHERE operation_id IS NOT NULL;

CREATE INDEX swarm_messages_channel_seq_idx
    ON swarm_messages (swarm_id, channel, seq ASC);

CREATE TABLE swarm_tasks (
    swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE,
    task_id TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'main',
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
    claimed_by_id TEXT,
    claimed_by_name TEXT,
    result_summary TEXT,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    PRIMARY KEY (swarm_id, task_id)
);

CREATE INDEX swarm_tasks_pending_idx
    ON swarm_tasks (swarm_id, status, created_at_ms ASC, task_id ASC)
    WHERE status = 'pending';

CREATE INDEX swarm_tasks_claimed_idx
    ON swarm_tasks (swarm_id, claimed_by_id)
    WHERE status = 'in_progress';

CREATE TABLE swarm_notices (
    completion_id TEXT PRIMARY KEY,
    swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE,
    parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    target_participant_id TEXT NOT NULL,
    target_seq BIGINT NOT NULL,
    covered_cursors_json TEXT NOT NULL DEFAULT '{}',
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

CREATE UNIQUE INDEX swarm_notices_one_active_idx
    ON swarm_notices (swarm_id, target_participant_id)
    WHERE state IN ('enqueued', 'accepted');

CREATE INDEX swarm_notices_parent_idx
    ON swarm_notices (parent_session_id, updated_at_ms DESC);

CREATE INDEX swarm_notices_unsettled_idx
    ON swarm_notices (created_at_ms ASC, completion_id ASC)
    WHERE state IN ('enqueued', 'accepted')
       OR (state = 'unknown' AND reason IN ('worker_stopped', 'turn_unconfirmed') AND echo_seq IS NOT NULL);

CREATE INDEX events_swarm_notice_echo_idx
    ON events (session_id, (payload ->> 'cmid'))
    WHERE payload ->> 'cmid' LIKE 'swarm-notice:%'
      AND payload ->> 'kind' = 'update'
      AND payload #>> '{update,sessionUpdate}' = 'user_message_chunk';

CREATE TABLE swarm_operations (
    caller_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    operation_id TEXT NOT NULL,
    action TEXT NOT NULL,
    args_hash TEXT NOT NULL,
    resolved_target_id TEXT,
    result_json TEXT NOT NULL,
    created_at_ms BIGINT NOT NULL,
    PRIMARY KEY (caller_session_id, operation_id)
);

CREATE INDEX swarm_operations_created_idx
    ON swarm_operations (created_at_ms);
