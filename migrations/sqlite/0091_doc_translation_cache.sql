CREATE TABLE doc_translation_cache (
    cache_key TEXT PRIMARY KEY,
    route_hash TEXT NOT NULL,
    target_lang TEXT NOT NULL,
    provider_model TEXT NOT NULL,
    prompt_ver TEXT NOT NULL,
    translated_md TEXT NOT NULL,
    byte_len INTEGER NOT NULL,
    created_at_ms INTEGER NOT NULL,
    last_accessed_ms INTEGER NOT NULL
);

CREATE INDEX idx_doc_translation_cache_lru ON doc_translation_cache (last_accessed_ms);
CREATE INDEX idx_doc_translation_cache_route ON doc_translation_cache (route_hash);
