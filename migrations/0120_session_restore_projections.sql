-- Equivalent compact restore inputs for PostgreSQL.
CREATE INDEX events_session_context_marker_idx ON events(
    session_id, seq DESC, (payload->'update'->>'sessionUpdate')
) WHERE payload->>'kind' = 'update'
    AND payload->'update'->>'sessionUpdate' IN (
        'user_message_chunk', 'cowboy_fork_origin', 'context_cleared', 'context_rolled_over'
    );

CREATE INDEX events_session_turn_control_idx ON events(session_id, seq DESC)
WHERE payload->>'kind' IS NULL
    OR (payload->>'kind' = 'lifecycle'
        AND NOT COALESCE(payload->>'status' IN ('starting','running','exited','crashed'), FALSE))
    OR (payload->>'kind' = 'update'
        AND payload->'update'->>'sessionUpdate' IS NULL);

CREATE INDEX events_session_auth_recovery_idx ON events(
    session_id, seq DESC, (COALESCE(strpos(payload->>'detail', 'Provider authentication required - ') > 0, FALSE))
) WHERE payload->>'kind' = 'turn_end'
    OR (payload->>'kind' = 'lifecycle'
        AND payload->>'status' = 'crashed'
        AND payload->>'detail' IS NOT NULL);
