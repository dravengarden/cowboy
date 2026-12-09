-- Content-addressed Markdown snapshots are private to a product user.
CREATE TABLE session_doc_snapshots (
    owner_user_id TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    content_bytes BYTEA NOT NULL,
    byte_len INTEGER NOT NULL CHECK (byte_len BETWEEN 0 AND 4194304 AND byte_len = octet_length(content_bytes)),
    truncated BOOLEAN NOT NULL DEFAULT FALSE,
    created_at_ms BIGINT NOT NULL,
    PRIMARY KEY (owner_user_id, sha256)
);

-- Session deletion is managed explicitly: promoted docs survive as detached
-- snapshots, whereas session-only docs are removed in the purge transaction.
CREATE TABLE session_pinned_docs (
    id TEXT PRIMARY KEY NOT NULL,
    owner_user_id TEXT NOT NULL,
    session_id TEXT,
    presented_by TEXT NOT NULL CHECK (presented_by IN ('human', 'agent')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unpinned')),
    source_kind TEXT NOT NULL CHECK (source_kind IN ('vasco_spec', 'workspace_file', 'session_message', 'draft_ref')),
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
    promoted_to_sidebar BOOLEAN NOT NULL DEFAULT FALSE,
    sidebar_folder_id TEXT NOT NULL DEFAULT '',
    trashed_at_ms BIGINT,
    card_id TEXT,
    card_event_seq BIGINT,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    FOREIGN KEY (owner_user_id, snapshot_sha) REFERENCES session_doc_snapshots(owner_user_id, sha256),
    FOREIGN KEY (owner_user_id, previous_snapshot_sha) REFERENCES session_doc_snapshots(owner_user_id, sha256)
);

CREATE INDEX session_pinned_docs_owner_session_idx
    ON session_pinned_docs(owner_user_id, session_id, status);
CREATE INDEX session_pinned_docs_owner_sidebar_idx
    ON session_pinned_docs(owner_user_id, promoted_to_sidebar, sidebar_folder_id);
CREATE INDEX session_pinned_docs_session_idx ON session_pinned_docs(session_id);
CREATE INDEX session_pinned_docs_snapshot_idx ON session_pinned_docs(owner_user_id, snapshot_sha);
CREATE INDEX session_pinned_docs_previous_snapshot_idx ON session_pinned_docs(owner_user_id, previous_snapshot_sha);
CREATE INDEX session_pinned_docs_retention_idx
    ON session_pinned_docs(updated_at_ms) WHERE status = 'unpinned' AND NOT promoted_to_sidebar;
