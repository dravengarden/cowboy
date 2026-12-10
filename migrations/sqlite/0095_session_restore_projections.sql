-- Compact transcript-derived restore inputs, maintained by ordinary event
-- writes (including retained Controller versions). Do not decode cold tails
-- to decide whether a native context exists or recovery work is outstanding.
CREATE INDEX events_session_context_marker_idx ON events(
    session_id, seq DESC, json_extract(payload, '$.update.sessionUpdate')
) WHERE json_extract(payload, '$.kind') = 'update'
    AND json_extract(payload, '$.update.sessionUpdate') IN (
        'user_message_chunk', 'cowboy_fork_origin', 'context_cleared', 'context_rolled_over'
    );

-- Activity already has a covering index. Lifecycle work evidence and unknown
-- event shapes also disprove an unused startup, even when not activity.
CREATE INDEX events_session_turn_control_idx ON events(session_id, seq DESC)
WHERE json_extract(payload, '$.kind') IS NULL
    OR (json_extract(payload, '$.kind') = 'lifecycle'
        AND NOT COALESCE(json_extract(payload, '$.status') IN ('starting','running','exited','crashed'), FALSE))
    OR (json_extract(payload, '$.kind') = 'update'
        AND json_extract(payload, '$.update.sessionUpdate') IS NULL);

-- A crash awaiting refreshed Provider credentials is reconciliation work.
-- Store the boolean classification, not an unbounded crash detail string.
CREATE INDEX events_session_auth_recovery_idx ON events(
    session_id, seq DESC, COALESCE(instr(json_extract(payload, '$.detail'), 'Provider authentication required - ') > 0, FALSE)
) WHERE json_extract(payload, '$.kind') = 'turn_end'
    OR (json_extract(payload, '$.kind') = 'lifecycle'
        AND json_extract(payload, '$.status') = 'crashed'
        AND json_extract(payload, '$.detail') IS NOT NULL);
