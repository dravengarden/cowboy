ALTER TABLE peer_watches ADD COLUMN terminal TEXT;
ALTER TABLE peer_watches ADD COLUMN reminders TEXT NOT NULL DEFAULT '[]';
