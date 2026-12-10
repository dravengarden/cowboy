-- Agent 1 is the legacy projection. Retain every predecessor key and index.
CREATE TABLE session_agents (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    agent_no INTEGER NOT NULL CHECK (agent_no >= 1),
    state TEXT NOT NULL CHECK (state IN ('active', 'retired')),
    provider TEXT NOT NULL,
    provider_account_id TEXT NOT NULL,
    provider_version TEXT NOT NULL,
    provider_generation_digest TEXT NOT NULL,
    provider_auth_generation INTEGER,
    provider_behavior TEXT,
    config_preferences TEXT NOT NULL,
    execution_binding TEXT,
    agent_session_id TEXT,
    created_at_ms INTEGER NOT NULL,
    retired_at_ms INTEGER,
    uninstalled_at_ms INTEGER,
    exit_evidence TEXT,
    PRIMARY KEY (session_id, agent_no)
);
CREATE UNIQUE INDEX session_agents_active_idx ON session_agents(session_id) WHERE state = 'active';

CREATE TABLE session_agent_segments (
    session_id TEXT NOT NULL,
    start_seq INTEGER NOT NULL CHECK (start_seq >= 0),
    agent_no INTEGER NOT NULL,
    PRIMARY KEY (session_id, start_seq),
    FOREIGN KEY (session_id, agent_no) REFERENCES session_agents(session_id, agent_no) ON DELETE CASCADE
);

INSERT INTO session_agents(session_id, agent_no, state, provider, provider_account_id, provider_version, provider_generation_digest, provider_auth_generation, provider_behavior, config_preferences, execution_binding, agent_session_id, created_at_ms)
SELECT id, 1, 'active', provider, provider_account_id, provider_version, provider_generation_digest, provider_auth_generation, provider_behavior, config_preferences, execution_binding, agent_session_id, created_at_ms FROM sessions;
INSERT INTO session_agent_segments(session_id, start_seq, agent_no)
SELECT id, 0, 1 FROM sessions;

CREATE TABLE session_agent_advances (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    operation_id TEXT NOT NULL,
    from_agent TEXT NOT NULL,
    to_agent TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN ('planned', 'stop_requested', 'machine_advanced', 'abort_requested', 'committed', 'aborted')),
    receipt TEXT,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (session_id, operation_id)
);
CREATE UNIQUE INDEX session_agent_advances_pending_idx ON session_agent_advances(session_id)
WHERE phase NOT IN ('committed', 'aborted');

CREATE TABLE provider_account_agent_stops (
    owner_user_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    agent_no INTEGER NOT NULL CHECK (agent_no >= 1),
    value TEXT NOT NULL,
    PRIMARY KEY (owner_user_id, operation_id, session_id, agent_no),
    FOREIGN KEY (owner_user_id, operation_id)
        REFERENCES provider_account_operations(owner_user_id, operation_id)
);

ALTER TABLE session_native_conversations ADD COLUMN agent_no INTEGER NOT NULL DEFAULT 1 CHECK (agent_no >= 1);
ALTER TABLE subagent_events ADD COLUMN agent_no INTEGER NOT NULL DEFAULT 1 CHECK (agent_no >= 1);
ALTER TABLE transcript_anchors ADD COLUMN agent_no INTEGER NOT NULL DEFAULT 1 CHECK (agent_no >= 1);
ALTER TABLE session_experiment_assignments ADD COLUMN agent_no INTEGER NOT NULL DEFAULT 1 CHECK (agent_no >= 1);
ALTER TABLE experiment_mcp_call_facts ADD COLUMN agent_no INTEGER NOT NULL DEFAULT 1 CHECK (agent_no >= 1);
ALTER TABLE turn_cache_facts ADD COLUMN agent_no INTEGER CHECK (agent_no >= 1);
ALTER TABLE session_cache_events ADD COLUMN agent_no INTEGER CHECK (agent_no >= 1);

CREATE UNIQUE INDEX idx_sea_agent_experiment
    ON session_experiment_assignments(session_id, session_created_at_ms, agent_no, experiment_id);
CREATE UNIQUE INDEX idx_sea_agent_effective_per_layer
    ON session_experiment_assignments(session_id, session_created_at_ms, agent_no, layer)
    WHERE arm_id IS NOT NULL;

CREATE INDEX events_context_boundary_v2_idx ON events(session_id, seq DESC)
    WHERE json_extract(payload, '$.update.sessionUpdate') IN ('context_cleared', 'context_rolled_over', 'agent_switched');
CREATE INDEX events_session_context_marker_v2_idx ON events(
    session_id, seq DESC, (json_extract(payload, '$.update.sessionUpdate')), (json_extract(payload, '$.update.resumesNative'))
) WHERE json_extract(payload, '$.kind') = 'update'
    AND json_extract(payload, '$.update.sessionUpdate') IN (
        'user_message_chunk', 'cowboy_fork_origin', 'context_cleared', 'context_rolled_over', 'agent_switched'
    );
