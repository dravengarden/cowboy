-- Record live native thread correlation and structured resume attribution on
-- turn_cache_facts so hibernation wake, native resume, context renewal, worker
-- epoch changes, and unknown vendor cache evictions stay strictly distinct.
ALTER TABLE turn_cache_facts
    ADD COLUMN IF NOT EXISTS agent_session_id TEXT;
ALTER TABLE turn_cache_facts
    ADD COLUMN IF NOT EXISTS resume_cause TEXT;
