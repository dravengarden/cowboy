-- Persist whether an active agent-presented pin requested human review/feedback,
-- enabling DB-only pending review notices and Attention projections without worktree I/O.
ALTER TABLE session_pinned_docs ADD COLUMN request_feedback BOOLEAN NOT NULL DEFAULT FALSE;
