-- Durable Controller-authoritative purge outbox for hard-deleted sessions'
-- native conversation artifacts (starting with Antigravity shared-home
-- conversations and their native subagent transcripts), plus scoped root
-- ownership history so context renewals never orphan replaced root UUIDs.
CREATE TABLE IF NOT EXISTS native_conversation_purges (
    operation_id TEXT PRIMARY KEY,
    machine_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    source_session_id TEXT NOT NULL,
    native_conversation_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'purging', 'deferred', 'completed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    last_detail TEXT,
    next_attempt_at_ms INTEGER NOT NULL DEFAULT 0,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    UNIQUE (machine_id, provider_id, account_id, source_session_id, native_conversation_id)
);

CREATE INDEX IF NOT EXISTS native_conversation_purges_pending_idx
    ON native_conversation_purges (state, next_attempt_at_ms, created_at_ms);

CREATE INDEX IF NOT EXISTS native_conversation_purges_scope_idx
    ON native_conversation_purges (machine_id, provider_id, account_id, native_conversation_id, state);

CREATE TABLE IF NOT EXISTS session_native_conversations (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    native_conversation_id TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    released_at_ms INTEGER,
    PRIMARY KEY (session_id, native_conversation_id)
);
