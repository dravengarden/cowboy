-- Stage 4: Target-hosted `run_workflow` durable ledger, child agents, RPC
-- idempotency receipts, and completion notices
-- (`docs/antigravity-stage4-run-workflow-design.md` §2).
-- Parent FKs use ON DELETE CASCADE to preserve rollback compatibility; hard-delete
-- safety for unconfirmed workflows/children is enforced in retention purge SQL.

CREATE TABLE workflows (
    workflow_id TEXT PRIMARY KEY,
    run_incarnation TEXT NOT NULL,
    parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL,
    provider_account_id TEXT NOT NULL DEFAULT '',
    runtime_machine_id TEXT NOT NULL,
    target_machine_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    args_hash TEXT NOT NULL,
    description TEXT NOT NULL,
    cwd TEXT NOT NULL,
    script_path TEXT,
    admitted_mode_rev BIGINT NOT NULL DEFAULT 0,
    plan_fence_pending INTEGER NOT NULL DEFAULT 0 CHECK (plan_fence_pending IN (0, 1)),
    parent_cutoff_seq BIGINT NOT NULL DEFAULT 0,
    trajectory_snapshot_json TEXT NOT NULL DEFAULT '[]',
    definitions_json TEXT NOT NULL DEFAULT '{}',
    clear_generation BIGINT NOT NULL DEFAULT 0,
    sync_wait_reserved INTEGER NOT NULL DEFAULT 0 CHECK (sync_wait_reserved IN (0, 1)),
    sync_wait_owner TEXT,
    sync_wait_lease_until_ms BIGINT,
    handoff_state TEXT NOT NULL DEFAULT 'pending' CHECK (
        handoff_state IN ('pending', 'sync_returned', 'async_enqueued', 'suppressed')
    ),
    handoff_payload_json TEXT,
    state TEXT NOT NULL CHECK (
        state IN (
            'starting',
            'running',
            'cancelling',
            'completed',
            'failed',
            'expired',
            'stopped',
            'interrupted'
        )
    ),
    cleanup_state TEXT NOT NULL DEFAULT 'unconfirmed' CHECK (
        cleanup_state IN ('unconfirmed', 'confirmed')
    ),
    target_cleanup_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (target_cleanup_confirmed IN (0, 1)),
    target_purged INTEGER NOT NULL DEFAULT 0 CHECK (target_purged IN (0, 1)),
    current_phase TEXT,
    exit_code INTEGER,
    error_line INTEGER,
    error_message TEXT,
    output_tail TEXT NOT NULL DEFAULT '',
    output_total_bytes BIGINT NOT NULL DEFAULT 0,
    output_truncated INTEGER NOT NULL DEFAULT 0 CHECK (output_truncated IN (0, 1)),
    deadline_ms BIGINT NOT NULL,
    created_at_ms BIGINT NOT NULL,
    started_at_ms BIGINT,
    finished_at_ms BIGINT,
    updated_at_ms BIGINT NOT NULL,
    UNIQUE (parent_session_id, operation_id)
);

CREATE INDEX workflows_parent_idx
    ON workflows (parent_session_id, created_at_ms DESC, workflow_id DESC);

CREATE INDEX workflows_target_active_idx
    ON workflows (target_machine_id, state, cleanup_state)
    WHERE state IN ('starting', 'running', 'cancelling') OR cleanup_state <> 'confirmed';

CREATE INDEX workflows_account_active_idx
    ON workflows (provider_account_id)
    WHERE state IN ('starting', 'running', 'cancelling') OR cleanup_state <> 'confirmed';

CREATE INDEX workflows_unconfirmed_idx
    ON workflows (updated_at_ms ASC, workflow_id ASC)
    WHERE cleanup_state <> 'confirmed';

CREATE TABLE workflow_events (
    workflow_id TEXT NOT NULL REFERENCES workflows(workflow_id) ON DELETE CASCADE,
    seq BIGINT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('phase', 'log')),
    phase_name TEXT,
    body TEXT NOT NULL,
    created_at_ms BIGINT NOT NULL,
    PRIMARY KEY (workflow_id, seq)
);

CREATE TABLE workflow_agents (
    agent_id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL REFERENCES workflows(workflow_id) ON DELETE CASCADE,
    parent_session_id TEXT NOT NULL,
    session_id TEXT NOT NULL UNIQUE,
    owner_user_id TEXT NOT NULL,
    provider_account_id TEXT NOT NULL DEFAULT '',
    runtime_machine_id TEXT NOT NULL,
    target_machine_id TEXT NOT NULL,
    create_rpc_id TEXT NOT NULL,
    phase_name TEXT,
    role TEXT,
    type_name TEXT NOT NULL,
    workspace_mode TEXT NOT NULL CHECK (workspace_mode IN ('inherit', 'share', 'branch')),
    workspace_path TEXT NOT NULL,
    branch_name TEXT,
    last_head_commit TEXT,
    model TEXT NOT NULL,
    enable_write_tools INTEGER NOT NULL DEFAULT 0 CHECK (enable_write_tools IN (0, 1)),
    enable_mcp_tools INTEGER NOT NULL DEFAULT 0 CHECK (enable_mcp_tools IN (0, 1)),
    system_prompt TEXT,
    single_shot INTEGER NOT NULL DEFAULT 1 CHECK (single_shot IN (0, 1)),
    state TEXT NOT NULL CHECK (
        state IN ('starting', 'running', 'waiting', 'stopping', 'killed', 'failed')
    ),
    runtime_cleanup_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (runtime_cleanup_confirmed IN (0, 1)),
    target_cleanup_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (target_cleanup_confirmed IN (0, 1)),
    session_soft_deleted INTEGER NOT NULL DEFAULT 0 CHECK (session_soft_deleted IN (0, 1)),
    cleanup_state TEXT NOT NULL DEFAULT 'unconfirmed' CHECK (
        cleanup_state IN ('unconfirmed', 'confirmed')
    ),
    turn_count INTEGER NOT NULL DEFAULT 0,
    active_turn_seq INTEGER NOT NULL DEFAULT 0,
    cancel_requested_turn_seq INTEGER,
    active_turn_token TEXT,
    active_rpc_id TEXT,
    active_schema_rev INTEGER NOT NULL DEFAULT 0,
    active_schema_json TEXT,
    active_dispatch_command_id TEXT,
    active_dispatch_worker_epoch TEXT,
    active_dispatch_floor_seq BIGINT NOT NULL DEFAULT 0,
    active_prompt_echo_seq BIGINT,
    turn_finish_seq INTEGER,
    turn_finish_json TEXT,
    last_error TEXT,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    closed_at_ms BIGINT,
    UNIQUE (workflow_id, create_rpc_id)
);

CREATE INDEX workflow_agents_workflow_idx
    ON workflow_agents (workflow_id, created_at_ms ASC, agent_id ASC);

CREATE INDEX workflow_agents_parent_idx
    ON workflow_agents (parent_session_id, cleanup_state);

CREATE INDEX workflow_agents_runtime_cap_idx
    ON workflow_agents (runtime_machine_id, state, cleanup_state)
    WHERE NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed');

CREATE INDEX workflow_agents_account_active_idx
    ON workflow_agents (provider_account_id)
    WHERE NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed');

CREATE TABLE workflow_rpc_receipts (
    workflow_id TEXT NOT NULL REFERENCES workflows(workflow_id) ON DELETE CASCADE,
    rpc_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (
        kind IN ('log', 'phase', 'agent_run', 'agent_turn', 'agent_close', 'cancel_tombstone')
    ),
    args_hash TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('pending', 'completed', 'cancelled', 'failed')),
    response_json TEXT,
    agent_id TEXT,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    PRIMARY KEY (workflow_id, rpc_id)
);

CREATE INDEX workflow_rpc_receipts_agent_idx
    ON workflow_rpc_receipts (workflow_id, agent_id)
    WHERE agent_id IS NOT NULL;

CREATE TABLE workflow_notices (
    completion_id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL UNIQUE REFERENCES workflows(workflow_id) ON DELETE CASCADE,
    parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    clear_generation BIGINT NOT NULL DEFAULT 0,
    state TEXT NOT NULL CHECK (
        state IN ('enqueued', 'pending_sync', 'accepted', 'consumed', 'unknown')
    ),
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

CREATE INDEX workflow_notices_parent_idx
    ON workflow_notices (parent_session_id, updated_at_ms DESC);

CREATE INDEX workflow_notices_unsettled_idx
    ON workflow_notices (created_at_ms ASC, completion_id ASC)
    WHERE state IN ('enqueued', 'pending_sync', 'accepted')
       OR (state = 'unknown' AND reason IN ('worker_stopped', 'turn_unconfirmed') AND echo_seq IS NOT NULL);

CREATE INDEX events_workflow_notice_echo_idx
    ON events (session_id, json_extract(payload, '$.cmid'))
    WHERE json_extract(payload, '$.cmid') LIKE 'workflow-notice:%'
      AND json_extract(payload, '$.kind') = 'update'
      AND json_extract(payload, '$.update.sessionUpdate') = 'user_message_chunk';
