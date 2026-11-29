-- Non-partial covering index on events(seq) so SQLite `SELECT count(*) FROM events`
-- in `storage_metrics()` scans compact index entries instead of the entire
-- `WITHOUT ROWID` table and its multi-gigabyte JSON payload B-tree.
CREATE INDEX IF NOT EXISTS events_seq_idx ON events (seq);
