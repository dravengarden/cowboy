-- A widget choice remains decided after the owner withdraws its prompt. The
-- delivery settlement is independent of the interaction's UI retirement.
ALTER TABLE session_widget_interactions ADD COLUMN delivery_settled BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE session_widget_interactions i SET delivery_settled = TRUE
WHERE EXISTS (
    SELECT 1 FROM sessions s
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.queue, '[]'::jsonb) || COALESCE(s.drafts, '[]'::jsonb)) m
    WHERE s.id = i.session_id AND m->>'cmid' = i.cmid
);
