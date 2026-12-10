-- Rebuild the table to widen its source-kind CHECK without losing existing pins.
CREATE TABLE session_pinned_docs_new (
    id TEXT PRIMARY KEY NOT NULL,
    owner_user_id TEXT NOT NULL,
    session_id TEXT,
    presented_by TEXT NOT NULL CHECK (presented_by IN ('human', 'agent')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unpinned')),
    source_kind TEXT NOT NULL CHECK (source_kind IN ('vasco_spec', 'workspace_file', 'session_message', 'draft_ref', 'plugin_resource')),
    title TEXT NOT NULL,
    title_source TEXT NOT NULL CHECK (title_source IN ('controller', 'agent', 'human')),
    summary TEXT,
    change_id TEXT,
    workspace_path TEXT,
    message_id TEXT,
    draft_id TEXT,
    machine_id TEXT,
    branch TEXT,
    worktree_head_sha TEXT,
    closed_commit_sha TEXT,
    revision_label TEXT NOT NULL,
    spec_digest TEXT,
    snapshot_sha TEXT NOT NULL,
    previous_snapshot_sha TEXT,
    promoted_to_sidebar INTEGER NOT NULL DEFAULT 0,
    sidebar_folder_id TEXT NOT NULL DEFAULT '',
    trashed_at_ms INTEGER,
    card_id TEXT,
    card_event_seq INTEGER,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    request_feedback BOOLEAN NOT NULL DEFAULT FALSE,
    resource_plugin_id TEXT,
    resource_kind TEXT,
    resource_uri TEXT,
    resource_key TEXT,
    CHECK (source_kind <> 'plugin_resource' OR (resource_plugin_id IS NOT NULL AND resource_kind IS NOT NULL AND resource_uri IS NOT NULL AND resource_key IS NOT NULL)),
    FOREIGN KEY (owner_user_id, snapshot_sha) REFERENCES session_doc_snapshots(owner_user_id, sha256),
    FOREIGN KEY (owner_user_id, previous_snapshot_sha) REFERENCES session_doc_snapshots(owner_user_id, sha256)
);

INSERT INTO session_pinned_docs_new (
    id, owner_user_id, session_id, presented_by, status,
    source_kind, title, title_source, summary, change_id,
    workspace_path, message_id, draft_id, machine_id, branch,
    worktree_head_sha, closed_commit_sha, revision_label, spec_digest, snapshot_sha,
    previous_snapshot_sha, promoted_to_sidebar, sidebar_folder_id, trashed_at_ms, card_id,
    card_event_seq, created_at_ms, updated_at_ms, request_feedback
)
SELECT
    id, owner_user_id, session_id, presented_by, status,
    source_kind, title, title_source, summary, change_id,
    workspace_path, message_id, draft_id, machine_id, branch,
    worktree_head_sha, closed_commit_sha, revision_label, spec_digest, snapshot_sha,
    previous_snapshot_sha, promoted_to_sidebar, sidebar_folder_id, trashed_at_ms, card_id,
    card_event_seq, created_at_ms, updated_at_ms, request_feedback
FROM session_pinned_docs;

DROP TABLE session_pinned_docs;
ALTER TABLE session_pinned_docs_new RENAME TO session_pinned_docs;

CREATE INDEX session_pinned_docs_owner_session_idx
    ON session_pinned_docs(owner_user_id, session_id, status);
CREATE INDEX session_pinned_docs_owner_sidebar_idx
    ON session_pinned_docs(owner_user_id, promoted_to_sidebar, sidebar_folder_id);
CREATE INDEX session_pinned_docs_session_idx ON session_pinned_docs(session_id);
CREATE INDEX session_pinned_docs_snapshot_idx ON session_pinned_docs(owner_user_id, snapshot_sha);
CREATE INDEX session_pinned_docs_previous_snapshot_idx ON session_pinned_docs(owner_user_id, previous_snapshot_sha);
CREATE INDEX session_pinned_docs_retention_idx
    ON session_pinned_docs(updated_at_ms) WHERE status = 'unpinned' AND NOT promoted_to_sidebar;
