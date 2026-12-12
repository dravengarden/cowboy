CREATE TABLE eval_rollups_session_daily (
    family TEXT NOT NULL,
    bucket_start_ms INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    session_created_at_ms INTEGER NOT NULL,
    dims_key TEXT NOT NULL,
    dims TEXT NOT NULL,
    n INTEGER NOT NULL,
    stats TEXT NOT NULL,
    PRIMARY KEY (family, bucket_start_ms, session_id, session_created_at_ms, dims_key)
);

CREATE INDEX eval_rollups_session_daily_time ON eval_rollups_session_daily (bucket_start_ms, family);

CREATE TABLE eval_session_rollup_days (
    family TEXT NOT NULL,
    day_start_ms INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('materialized', 'sealed')),
    source_facts INTEGER NOT NULL,
    excluded_facts INTEGER NOT NULL,
    materialized_at_ms INTEGER NOT NULL,
    PRIMARY KEY (family, day_start_ms)
);

CREATE INDEX eval_session_rollup_days_time ON eval_session_rollup_days (day_start_ms, family);

CREATE TABLE eval_session_rollup_dirty (
    family TEXT NOT NULL,
    day_start_ms INTEGER NOT NULL,
    token TEXT NOT NULL,
    PRIMARY KEY (family, day_start_ms)
);

CREATE INDEX eval_session_rollup_dirty_time ON eval_session_rollup_dirty (day_start_ms, family);
CREATE INDEX eval_facts_family_observed_id ON eval_facts (family, observed_at_ms, fact_id);

-- Backend-specific capture hooks.
-- The hourly mark is already deduplicated by the capture and projector writers.
CREATE TRIGGER eval_mark_session_rollup_dirty_insert
AFTER INSERT ON eval_rollup_dirty
BEGIN
    INSERT INTO eval_session_rollup_dirty (family, day_start_ms, token)
    SELECT NEW.family, day_ms, lower(hex(randomblob(16)))
    FROM (
        SELECT CAST(NEW.bucket_start_ms - (NEW.bucket_start_ms % 86400000 + 86400000) % 86400000 AS INTEGER) AS day_ms
    )
    WHERE day_ms >= COALESCE(
        (SELECT CAST(value AS INTEGER) FROM eval_meta WHERE key = 'session_daily_sealed_before_ms'),
        -9223372036854775808
    )
    ON CONFLICT (family, day_start_ms) DO UPDATE SET token = excluded.token;
END;

CREATE TRIGGER eval_mark_session_rollup_dirty_update
AFTER UPDATE ON eval_rollup_dirty
BEGIN
    INSERT INTO eval_session_rollup_dirty (family, day_start_ms, token)
    SELECT NEW.family, day_ms, lower(hex(randomblob(16)))
    FROM (
        SELECT CAST(NEW.bucket_start_ms - (NEW.bucket_start_ms % 86400000 + 86400000) % 86400000 AS INTEGER) AS day_ms
    )
    WHERE day_ms >= COALESCE(
        (SELECT CAST(value AS INTEGER) FROM eval_meta WHERE key = 'session_daily_sealed_before_ms'),
        -9223372036854775808
    )
    ON CONFLICT (family, day_start_ms) DO UPDATE SET token = excluded.token;
END;

-- Count only newly inserted facts, including facts without an identity.
CREATE TRIGGER eval_count_late_session_fact
AFTER INSERT ON eval_facts
WHEN NEW.observed_at_ms < (
    SELECT CAST(value AS INTEGER) FROM eval_meta WHERE key = 'session_daily_sealed_before_ms'
)
BEGIN
    INSERT INTO eval_meta (key, value) VALUES ('session_daily_late_facts', '1')
    ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(eval_meta.value AS INTEGER) + 1 AS TEXT);
END;
