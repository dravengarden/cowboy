ALTER TABLE sessions ADD COLUMN colocated_failure JSONB;
ALTER TABLE sessions ADD COLUMN colocated_request_id TEXT;
