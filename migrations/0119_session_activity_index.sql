-- Index the latest qualifying event without evaluating payload JSON on restore.
-- Keep the predicate aligned with NON_ACTIVITY_SESSION_UPDATES_SQL in model.rs.
CREATE INDEX events_session_activity_idx ON events(session_id, seq DESC) INCLUDE (ts)
WHERE NOT (
    payload->>'kind' = 'lifecycle'
    OR (payload->>'kind' = 'update'
        AND payload->'update'->>'sessionUpdate' IN (
            'available_commands_update', 'current_mode_update', 'config_option_update',
            'usage_update', 'session_info_update'
        ))
);
