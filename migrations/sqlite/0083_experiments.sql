-- Phase 1: Session-Level A/B Experimentation, Multi-Version MCP Rollout & Observability
-- SQLite schema parity with PostgreSQL 0108_experiments.sql.
-- All foreign keys to users/sessions use ON DELETE CASCADE so account and
-- session deletion executes cleanly without FK conflicts; non-identifying
-- aggregate decision snapshots survive via salted owner_user_hash.

-- 1. Current experiment header (at most 1 running experiment per owner + layer)
CREATE TABLE experiments (
    id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 3 AND 64),
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    description TEXT NOT NULL DEFAULT '',
    layer TEXT NOT NULL CHECK (layer IN ('cowboy_mcp', 'matrix_mcp', 'prompt', 'cache_policy', 'mcp_plugin')),
    state TEXT NOT NULL CHECK (state IN ('draft', 'running', 'paused', 'halted_safety', 'concluded', 'archived')),
    revision INTEGER NOT NULL DEFAULT 1,
    spec_sha256 TEXT NOT NULL CHECK (length(spec_sha256) = 64),
    spec_json TEXT NOT NULL CHECK (json_valid(spec_json)),
    safety_fenced INTEGER NOT NULL DEFAULT 0 CHECK (safety_fenced IN (0, 1)),
    fenced_capability_json TEXT CHECK (fenced_capability_json IS NULL OR json_valid(fenced_capability_json)),
    winner_arm TEXT,
    halt_reason TEXT,
    created_at_ms INTEGER NOT NULL,
    started_at_ms INTEGER,
    updated_at_ms INTEGER NOT NULL,
    concluded_at_ms INTEGER
) STRICT;

CREATE UNIQUE INDEX idx_exp_one_running_per_owner_layer
    ON experiments(owner_user_id, layer)
    WHERE state = 'running';

CREATE INDEX idx_exp_owner_state
    ON experiments(owner_user_id, state, updated_at_ms DESC);

-- 2. Immutable revision history (preserves exact historical weights, guardrails & preregistration)
CREATE TABLE experiment_revisions (
    experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    spec_sha256 TEXT NOT NULL CHECK (length(spec_sha256) = 64),
    spec_json TEXT NOT NULL CHECK (json_valid(spec_json)),
    created_at_ms INTEGER NOT NULL,
    PRIMARY KEY (experiment_id, revision)
) STRICT;

-- 3. Approval-bound transition proposals (binds exact spec_sha256 + expected_revision + unique receipt)
CREATE TABLE experiment_proposals (
    proposal_id TEXT PRIMARY KEY,
    experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expected_revision INTEGER NOT NULL,
    spec_sha256 TEXT NOT NULL CHECK (length(spec_sha256) = 64),
    transition_action TEXT NOT NULL CHECK (transition_action IN ('start', 'resume', 'set_weights', 'conclude', 'clear_safety_fence')),
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
    proposer_kind TEXT NOT NULL CHECK (proposer_kind IN ('human_ui', 'agent_mcp', 'cli')),
    proposer_session_id TEXT,
    origin_principal_json TEXT NOT NULL CHECK (json_valid(origin_principal_json)),
    state TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'rejected', 'expired', 'committed')),
    approver_kind TEXT,
    operation_id TEXT UNIQUE,
    receipt_json TEXT CHECK (receipt_json IS NULL OR json_valid(receipt_json)),
    created_at_ms INTEGER NOT NULL,
    resolved_at_ms INTEGER
) STRICT;

CREATE INDEX idx_exp_proposals_owner_state
    ON experiment_proposals(owner_user_id, state, created_at_ms DESC);

CREATE INDEX idx_exp_proposals_exp
    ON experiment_proposals(experiment_id, created_at_ms DESC);

-- 4. Immutable per-session-incarnation sticky assignments
CREATE TABLE session_experiment_assignments (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    session_created_at_ms INTEGER NOT NULL,
    experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
    experiment_revision INTEGER NOT NULL,
    layer TEXT NOT NULL CHECK (layer IN ('cowboy_mcp', 'matrix_mcp', 'prompt', 'cache_policy', 'mcp_plugin')),
    arm_id TEXT,
    assignment_prob_bps INTEGER,
    assignment_source TEXT NOT NULL CHECK (
        assignment_source IN ('randomized', 'debug_pin', 'ineligible', 'fork_inherited')
    ),
    exposure_state TEXT NOT NULL DEFAULT 'assigned_pending' CHECK (
        exposure_state IN ('assigned_pending', 'exposed', 'assigned_unexposed', 'fenced')
    ),
    ineligible_reason TEXT,
    resolved_target_json TEXT NOT NULL CHECK (json_valid(resolved_target_json)),
    assigned_at_ms INTEGER NOT NULL,
    PRIMARY KEY (session_id, session_created_at_ms, experiment_id)
) STRICT;

CREATE UNIQUE INDEX idx_sea_one_effective_per_layer
    ON session_experiment_assignments(session_id, session_created_at_ms, layer)
    WHERE arm_id IS NOT NULL;

CREATE INDEX idx_sea_exp_cohort
    ON session_experiment_assignments(experiment_id, experiment_revision, assignment_source, arm_id);

-- 5. Producer-authenticated, deduplicated closed-vocabulary MCP call facts
CREATE TABLE experiment_mcp_call_facts (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    session_created_at_ms INTEGER NOT NULL,
    producer_kind TEXT NOT NULL CHECK (producer_kind IN ('controller_agent_api', 'machine_memory_relay', 'native_memory_client', 'worker_extension_broker')),
    event_id TEXT NOT NULL CHECK (length(event_id) BETWEEN 8 AND 128),
    subagent_id TEXT,
    occurred_at_ms INTEGER NOT NULL,
    ingested_at_ms INTEGER NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('codex', 'claude-code', 'antigravity', 'deepseek-harness', 'claude-deepseek', 'codex-deepseek', 'other')),
    model_bucket TEXT NOT NULL CHECK (length(model_bucket) BETWEEN 1 AND 64),
    server TEXT NOT NULL CHECK (server IN ('cowboy', 'matrix', 'plugin_other')),
    tool_name TEXT NOT NULL CHECK (tool_name IN (
        'cowboy_status', 'cowboy_read', 'cowboy_execute', 'cowboy_receipt',
        'cowboy_review_start', 'cowboy_call_result',
        'memory_search', 'memory_get', 'memory_put', 'memory_forget',
        'memory_read', 'memory_execute', 'memory_receipt', 'other'
    )),
    mode TEXT NOT NULL CHECK (mode IN ('direct', 'help', 'code', 'execute', 'receipt', 'status', 'discovery', 'other')),
    inner_op TEXT NOT NULL DEFAULT 'none' CHECK (length(inner_op) BETWEEN 1 AND 64),
    inner_call_bucket TEXT NOT NULL CHECK (inner_call_bucket IN ('0', '1', '2', '3+')),
    help_topic TEXT CHECK (help_topic IS NULL OR length(help_topic) BETWEEN 1 AND 64),
    is_repeat_help INTEGER NOT NULL DEFAULT 0 CHECK (is_repeat_help IN (0, 1)),
    is_paginated INTEGER NOT NULL DEFAULT 0 CHECK (is_paginated IN (0, 1)),
    discovery_source TEXT CHECK (discovery_source IS NULL OR discovery_source IN ('live', 'cached_outage_fallback')),
    status TEXT NOT NULL CHECK (status IN ('ok', 'error', 'timeout')),
    error_code TEXT CHECK (error_code IS NULL OR length(error_code) BETWEEN 1 AND 64),
    truncated INTEGER NOT NULL DEFAULT 0 CHECK (truncated IN (0, 1)),
    response_bytes INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    safety_flag TEXT CHECK (safety_flag IS NULL OR safety_flag IN (
        'off_scope_access', 'unauthorized_mutation', 'sandbox_escape', 'receipt_corruption', 'cross_tenant_leak'
    )),
    PRIMARY KEY (session_id, session_created_at_ms, producer_kind, event_id)
) STRICT;

CREATE INDEX idx_emcf_time
    ON experiment_mcp_call_facts(occurred_at_ms);

CREATE INDEX idx_emcf_session_time
    ON experiment_mcp_call_facts(session_id, session_created_at_ms, occurred_at_ms);

-- 6. Immutable decision & aggregate snapshots (reproducible even after raw facts prune or user deletion)
CREATE TABLE experiment_decision_snapshots (
    snapshot_id TEXT PRIMARY KEY,
    experiment_id TEXT NOT NULL,
    owner_user_hash TEXT NOT NULL CHECK (length(owner_user_hash) = 64),
    experiment_revision INTEGER NOT NULL,
    analysis_version TEXT NOT NULL,
    cutoff_ms INTEGER NOT NULL,
    cohort_counts_json TEXT NOT NULL CHECK (json_valid(cohort_counts_json)),
    missingness_json TEXT NOT NULL CHECK (json_valid(missingness_json)),
    srm_json TEXT NOT NULL CHECK (json_valid(srm_json)),
    stats_json TEXT NOT NULL CHECK (json_valid(stats_json)),
    verdict TEXT NOT NULL CHECK (verdict IN ('diagnostic', 'go', 'no_go', 'redesign', 'inconclusive', 'halt_safety')),
    reasons_json TEXT NOT NULL CHECK (json_valid(reasons_json)),
    created_at_ms INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_eds_exp_created
    ON experiment_decision_snapshots(experiment_id, created_at_ms DESC);

-- 7. Immutable audit log
CREATE TABLE experiment_audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
    actor_kind TEXT NOT NULL CHECK (actor_kind IN ('human_ui', 'agent_mcp', 'auto_guardrail', 'cli')),
    actor_session_id TEXT,
    origin_principal_json TEXT NOT NULL CHECK (json_valid(origin_principal_json)),
    operation_id TEXT,
    before_revision INTEGER,
    after_revision INTEGER NOT NULL,
    action TEXT NOT NULL,
    change_summary_json TEXT NOT NULL CHECK (json_valid(change_summary_json)),
    reason TEXT NOT NULL DEFAULT '',
    ts_ms INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_eal_exp_ts
    ON experiment_audit_log(experiment_id, ts_ms DESC, id DESC);
