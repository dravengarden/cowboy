ALTER TABLE session_pinned_docs DROP CONSTRAINT session_pinned_docs_source_kind_check;
ALTER TABLE session_pinned_docs
    ADD CONSTRAINT session_pinned_docs_source_kind_check CHECK (source_kind IN ('vasco_spec', 'workspace_file', 'session_message', 'draft_ref', 'plugin_resource')),
    ADD COLUMN resource_plugin_id TEXT,
    ADD COLUMN resource_kind TEXT,
    ADD COLUMN resource_uri TEXT,
    ADD COLUMN resource_key TEXT,
    ADD CONSTRAINT session_pinned_docs_plugin_resource_check CHECK (source_kind <> 'plugin_resource' OR (resource_plugin_id IS NOT NULL AND resource_kind IS NOT NULL AND resource_uri IS NOT NULL AND resource_key IS NOT NULL));
