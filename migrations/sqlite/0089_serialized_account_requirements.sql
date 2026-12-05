CREATE TABLE serialized_account_requirements (
    machine_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    account_id TEXT NOT NULL,
    PRIMARY KEY (machine_id, provider, account_id)
);
