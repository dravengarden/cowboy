CREATE TABLE eval_facts (
    fact_id TEXT NOT NULL PRIMARY KEY,
    family TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    observed_at_ms INTEGER NOT NULL,
    ingested_at_ms INTEGER NOT NULL,
    lane TEXT NOT NULL,
    owner_user_id TEXT,
    session_id TEXT,
    session_created_at_ms INTEGER,
    agent_no INTEGER,
    session_origin TEXT,
    eval_trial_id TEXT,
    task_episode_id TEXT,
    turn_seq INTEGER,
    provider TEXT,
    provider_version TEXT,
    model TEXT,
    effort TEXT,
    account_id TEXT,
    machine_id TEXT,
    execution_mode TEXT,
    workspace_key TEXT,
    release_set_digest TEXT,
    config_digest TEXT,
    dims TEXT NOT NULL,
    measures TEXT NOT NULL
);

CREATE INDEX eval_facts_family_observed ON eval_facts (family, observed_at_ms);
CREATE INDEX eval_facts_observed ON eval_facts (observed_at_ms);
CREATE INDEX eval_facts_session_family ON eval_facts (session_id, session_created_at_ms, family);
CREATE INDEX eval_facts_ingested ON eval_facts (ingested_at_ms);

CREATE TABLE eval_digests (
    digest TEXT NOT NULL PRIMARY KEY,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    first_seen_ms INTEGER NOT NULL
);

CREATE TABLE eval_projector_state (
    family TEXT NOT NULL PRIMARY KEY,
    cursor TEXT NOT NULL,
    rows_projected INTEGER NOT NULL,
    last_error_code TEXT,
    updated_at_ms INTEGER NOT NULL
);

CREATE TABLE eval_session_cursors (
    session_id TEXT NOT NULL,
    session_created_at_ms INTEGER NOT NULL,
    last_seq INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (session_id, session_created_at_ms)
);

CREATE TABLE eval_rollups_hourly (
    family TEXT NOT NULL,
    bucket_start_ms INTEGER NOT NULL,
    dims_key TEXT NOT NULL,
    dims TEXT NOT NULL,
    n INTEGER NOT NULL,
    stats TEXT NOT NULL,
    PRIMARY KEY (family, bucket_start_ms, dims_key)
);

CREATE TABLE eval_rollups_daily (
    family TEXT NOT NULL,
    bucket_start_ms INTEGER NOT NULL,
    dims_key TEXT NOT NULL,
    dims TEXT NOT NULL,
    n INTEGER NOT NULL,
    stats TEXT NOT NULL,
    PRIMARY KEY (family, bucket_start_ms, dims_key)
);

CREATE TABLE eval_rollup_dirty (
    family TEXT NOT NULL,
    bucket_start_ms INTEGER NOT NULL,
    PRIMARY KEY (family, bucket_start_ms)
);

CREATE TABLE eval_meta (
    key TEXT NOT NULL PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE eval_account_windows (
    account_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    limit_id TEXT NOT NULL,
    observed_at_ms INTEGER NOT NULL,
    used_ppm INTEGER NOT NULL,
    resets_at_ms INTEGER,
    PRIMARY KEY (account_id, limit_id, observed_at_ms)
);
