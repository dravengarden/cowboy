-- A widget choice remains decided after the owner withdraws its prompt.
ALTER TABLE session_widget_interactions ADD COLUMN delivery_settled BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE session_widget_interactions AS i SET delivery_settled = TRUE
WHERE EXISTS (
    SELECT 1 FROM sessions s, json_each(s.queue) m
    WHERE s.id = i.session_id AND json_extract(m.value, '$.cmid') = i.cmid
) OR EXISTS (
    SELECT 1 FROM sessions s, json_each(s.drafts) m
    WHERE s.id = i.session_id AND json_extract(m.value, '$.cmid') = i.cmid
);
