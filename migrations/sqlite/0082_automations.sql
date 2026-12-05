-- Phase 1A: Cowboy Automations durable schema (docs/automations.md §5.1).
-- Strictly additive tables and additive columns in DAG order so PostgreSQL-to-SQLite
-- store copy succeeds in a single FK-checked pass, and predecessor Controllers ignore
-- these tables and columns safely on downgrade.

ALTER TABLE web_push_subscriptions
    ADD COLUMN subscription_generation BIGINT NOT NULL DEFAULT 1;

CREATE TABLE automations (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL CHECK (state IN (
        'pending_approval', 'active', 'paused', 'circuit_open', 'archived'
    )),
    circuit_open_latched BOOLEAN NOT NULL DEFAULT FALSE,
    active_revision_id TEXT,
    pending_revision_id TEXT,
    last_run_id TEXT,
    pause_epoch BIGINT NOT NULL DEFAULT 0,
    schedule_anchor_ms BIGINT,
    last_scheduled_slot_ms BIGINT,
    next_slot_at_ms BIGINT,
    next_due_at_ms BIGINT,
    consecutive_failures BIGINT NOT NULL DEFAULT 0,
    last_manual_run_at_ms BIGINT,
    state_version BIGINT NOT NULL DEFAULT 0,
    state_digest TEXT NOT NULL DEFAULT '',
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    archived_at_ms BIGINT
);

CREATE UNIQUE INDEX idx_automations_owner_slug_active
    ON automations (owner_user_id, slug)
    WHERE state <> 'archived';

CREATE INDEX idx_automations_owner_state
    ON automations (owner_user_id, state, updated_at_ms DESC);

CREATE INDEX idx_automations_due
    ON automations (next_due_at_ms ASC)
    WHERE state = 'active' AND circuit_open_latched = FALSE AND next_due_at_ms IS NOT NULL;

CREATE TABLE automation_revisions (
    id TEXT PRIMARY KEY,
    automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL,
    revision_seq BIGINT NOT NULL,
    approval_status TEXT NOT NULL CHECK (approval_status IN (
        'pending', 'approved', 'rejected', 'superseded'
    )),
    definition_digest TEXT NOT NULL,
    bundle_definition_digest TEXT NOT NULL DEFAULT '',
    context_tree_digest TEXT NOT NULL,
    bundle_bytes BIGINT NOT NULL,
    canonical_config_json TEXT NOT NULL,
    prompt_text TEXT NOT NULL,
    context_files_json TEXT NOT NULL,
    pinned_files_json TEXT NOT NULL,
    execution_machine_id TEXT NOT NULL,
    execution_machine_fingerprint TEXT NOT NULL DEFAULT '',
    runtime_machine_id TEXT NOT NULL,
    runtime_machine_fingerprint TEXT NOT NULL DEFAULT '',
    workspace_id TEXT NOT NULL DEFAULT '',
    workspace_canonical_path TEXT NOT NULL DEFAULT '',
    pinned_runtime_id TEXT,
    pinned_exec_sha256 TEXT,
    execution_profile TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    provider_account_id TEXT,
    staged_by_session_id TEXT,
    approved_by_user_id TEXT,
    approved_at_ms BIGINT,
    rejected_by_user_id TEXT,
    rejected_at_ms BIGINT,
    created_at_ms BIGINT NOT NULL,
    UNIQUE (automation_id, revision_seq)
);

CREATE INDEX idx_automation_revisions_auto_status
    ON automation_revisions (automation_id, approval_status, revision_seq DESC);

CREATE INDEX idx_automation_revisions_owner
    ON automation_revisions (owner_user_id, created_at_ms DESC);

CREATE TABLE automation_runs (
    id TEXT PRIMARY KEY,
    automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    revision_id TEXT NOT NULL REFERENCES automation_revisions(id) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL,
    trigger_source TEXT NOT NULL CHECK (trigger_source IN (
        'scheduled', 'manual', 'queued_followup'
    )),
    scheduled_slot_ms BIGINT,
    due_at_ms BIGINT,
    pause_epoch BIGINT NOT NULL DEFAULT 0,
    provider_account_id TEXT NOT NULL DEFAULT '',
    execution_machine_id TEXT NOT NULL,
    runtime_machine_id TEXT NOT NULL,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    active_turn_id TEXT,
    worker_epoch TEXT,
    command_id TEXT,
    provider_generation_digest TEXT,
    target_executor_digest TEXT,
    workspace_incarnation_id TEXT,
    state TEXT NOT NULL CHECK (state IN (
        'admitted', 'deferred_quota', 'deferred_capacity', 'queued_followup',
        'preflight_running', 'session_starting', 'running', 'awaiting_input',
        'stopping', 'settling', 'completed', 'quiet', 'needs_attention',
        'failed', 'cancelled', 'skipped', 'deferred_expired'
    )),
    deferred_until_ms BIGINT,
    defer_expires_at_ms BIGINT,
    defer_attempts BIGINT NOT NULL DEFAULT 0,
    defer_reason TEXT,
    base_state_version BIGINT NOT NULL DEFAULT 0,
    committed_state_version BIGINT,
    state_disposition TEXT CHECK (state_disposition IS NULL OR state_disposition IN (
        'committed', 'unchanged', 'discarded', 'never_staged'
    )),
    preflight_json TEXT,
    outcome_json TEXT,
    malformed_outcome_attempted BOOLEAN NOT NULL DEFAULT FALSE,
    headline TEXT,
    summary_md TEXT,
    artifacts_json TEXT,
    unstructured BOOLEAN NOT NULL DEFAULT FALSE,
    usage_json TEXT,
    error_code TEXT,
    error_detail TEXT,
    stop_requested_at_ms BIGINT,
    stop_reason TEXT,
    seen_at_ms BIGINT,
    created_at_ms BIGINT NOT NULL,
    started_at_ms BIGINT,
    finished_at_ms BIGINT,
    updated_at_ms BIGINT NOT NULL
);

CREATE UNIQUE INDEX idx_automation_runs_slot
    ON automation_runs (automation_id, scheduled_slot_ms)
    WHERE scheduled_slot_ms IS NOT NULL;

CREATE UNIQUE INDEX idx_automation_runs_one_primary
    ON automation_runs (automation_id)
    WHERE state IN (
        'admitted', 'deferred_quota', 'deferred_capacity', 'preflight_running',
        'session_starting', 'running', 'awaiting_input', 'stopping', 'settling'
    );

CREATE UNIQUE INDEX idx_automation_runs_one_queued
    ON automation_runs (automation_id)
    WHERE state = 'queued_followup';

CREATE INDEX idx_automation_runs_triage
    ON automation_runs (owner_user_id, finished_at_ms DESC)
    WHERE seen_at_ms IS NULL AND state IN ('completed', 'needs_attention', 'failed');

CREATE INDEX idx_automation_runs_admitted
    ON automation_runs (created_at_ms ASC)
    WHERE state = 'admitted';

CREATE INDEX idx_automation_runs_stopping
    ON automation_runs (updated_at_ms ASC)
    WHERE state IN ('stopping', 'settling');

CREATE INDEX idx_automation_runs_deferred
    ON automation_runs (deferred_until_ms ASC)
    WHERE state IN ('deferred_quota', 'deferred_capacity') AND deferred_until_ms IS NOT NULL;

CREATE INDEX idx_automation_runs_auto_created
    ON automation_runs (automation_id, created_at_ms DESC);

CREATE INDEX idx_automation_runs_session
    ON automation_runs (session_id)
    WHERE session_id IS NOT NULL;

CREATE TABLE automation_run_descendants (
    run_id TEXT NOT NULL REFERENCES automation_runs(id) ON DELETE CASCADE,
    child_session_id TEXT NOT NULL,
    cleanup_state TEXT NOT NULL CHECK (cleanup_state IN ('active', 'stopping', 'confirmed')),
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    PRIMARY KEY (run_id, child_session_id)
);

CREATE TABLE automation_capacity_locks (
    lock_key TEXT PRIMARY KEY,
    updated_at_ms BIGINT NOT NULL
);

CREATE TABLE automation_machine_fences (
    run_id TEXT PRIMARY KEY REFERENCES automation_runs(id) ON DELETE CASCADE,
    machine_id TEXT NOT NULL,
    fence_kind TEXT NOT NULL CHECK (fence_kind IN (
        'stop_run', 'discard_state', 'cleanup_workspace'
    )),
    state TEXT NOT NULL CHECK (state IN ('pending', 'confirmed')),
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL
);

CREATE INDEX idx_automation_machine_fences_pending
    ON automation_machine_fences (machine_id, created_at_ms ASC)
    WHERE state = 'pending';

CREATE TABLE automation_approval_challenges (
    challenge_id TEXT PRIMARY KEY,
    automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'challenge' CHECK (kind IN ('intent', 'challenge')),
    action TEXT NOT NULL CHECK (action IN (
        'approve', 'reject', 'resume_circuit', 'archive'
    )),
    revision_id TEXT,
    expected_definition_digest TEXT,
    expected_context_tree_digest TEXT,
    expected_pause_epoch BIGINT NOT NULL DEFAULT 0,
    expected_state TEXT NOT NULL DEFAULT '',
    operation_id TEXT NOT NULL DEFAULT '',
    browser_session_id TEXT,
    token_sha256 TEXT NOT NULL UNIQUE,
    state TEXT NOT NULL CHECK (state IN ('pending', 'consumed', 'expired')),
    expires_at_ms BIGINT NOT NULL,
    consumed_at_ms BIGINT,
    created_at_ms BIGINT NOT NULL
);

CREATE INDEX idx_automation_approval_challenges_auto
    ON automation_approval_challenges (automation_id, state, expires_at_ms);

CREATE TABLE automation_operation_receipts (
    owner_user_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    action TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('committed', 'rejected')),
    response_json TEXT NOT NULL,
    created_at_ms BIGINT NOT NULL,
    PRIMARY KEY (owner_user_id, operation_id)
);

CREATE TABLE automation_notification_intents (
    dedupe_key TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES automation_runs(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (category IN ('completed', 'needs_attention', 'failed')),
    headline TEXT NOT NULL,
    due_at_ms BIGINT NOT NULL,
    expires_at_ms BIGINT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN (
        'pending', 'expanded', 'resolved', 'expired'
    )),
    created_at_ms BIGINT NOT NULL
);

CREATE INDEX idx_automation_notification_intents_due
    ON automation_notification_intents (due_at_ms ASC)
    WHERE state = 'pending';

CREATE TABLE automation_notification_deliveries (
    dedupe_key TEXT NOT NULL REFERENCES automation_notification_intents(dedupe_key) ON DELETE CASCADE,
    endpoint_sha256 TEXT NOT NULL,
    subscription_generation BIGINT NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sent', 'failed', 'dropped')),
    attempts BIGINT NOT NULL DEFAULT 0,
    next_attempt_at_ms BIGINT NOT NULL,
    PRIMARY KEY (dedupe_key, endpoint_sha256)
);

CREATE INDEX idx_automation_notification_deliveries_due
    ON automation_notification_deliveries (next_attempt_at_ms ASC)
    WHERE state = 'pending';

CREATE TABLE web_push_subscription_capabilities (
    endpoint_sha256 TEXT PRIMARY KEY REFERENCES web_push_subscriptions(endpoint_sha256) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL,
    subscription_generation BIGINT NOT NULL DEFAULT 1,
    max_payload_version BIGINT NOT NULL DEFAULT 1,
    updated_at_ms BIGINT NOT NULL
);

CREATE TABLE automation_notification_prefs (
    endpoint_sha256 TEXT PRIMARY KEY REFERENCES web_push_subscriptions(endpoint_sha256) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL,
    completed BOOLEAN NOT NULL DEFAULT TRUE,
    needs_attention BOOLEAN NOT NULL DEFAULT TRUE,
    failed BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at_ms BIGINT NOT NULL
);
