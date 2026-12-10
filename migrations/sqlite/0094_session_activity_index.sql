-- Cover latest activity without reading event payloads at Controller restore.
-- Keep the predicate aligned with NON_ACTIVITY_SESSION_UPDATES_SQL in model.rs.
-- SQLite maintains this index on insert, canonical UPSERT, and deletion,
-- including writes made by older Controllers during a rollback.
CREATE INDEX events_session_activity_idx ON events(session_id, seq DESC, ts_ms)
WHERE NOT (
    json_extract(payload, '$.kind') = 'lifecycle'
    OR (json_extract(payload, '$.kind') = 'update'
        AND json_extract(payload, '$.update.sessionUpdate') IN (
            'available_commands_update', 'current_mode_update', 'config_option_update',
            'usage_update', 'session_info_update'
        ))
);
