CREATE TABLE provider_native_login_renewals (
    owner_user_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    machine_id TEXT NOT NULL,
    generation INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    observed_at_ms INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    cleared_at_ms INTEGER NOT NULL DEFAULT 0,
    superseded_by_generation INTEGER NOT NULL DEFAULT 0,
    finalized_generation INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_user_id, account_id, machine_id)
);
