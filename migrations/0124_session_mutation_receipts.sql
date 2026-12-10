-- Inert phase-one schema. No production writer is enabled by this migration.
CREATE TABLE session_mutation_receipts (
    authority_scope TEXT NOT NULL,
    command_domain TEXT NOT NULL,
    target_scope TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    format_version INTEGER NOT NULL CHECK (format_version > 0),
    outcome_json TEXT NOT NULL,
    PRIMARY KEY (authority_scope, command_domain, target_scope, operation_id)
);
