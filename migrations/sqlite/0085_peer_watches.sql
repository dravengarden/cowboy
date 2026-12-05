CREATE TABLE peer_watches (
    sender TEXT NOT NULL,
    target TEXT NOT NULL,
    prompt TEXT NOT NULL,
    owner TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('submit', 'create')),
    started_at_ms INTEGER NOT NULL,
    generation TEXT NOT NULL,
    sender_created_at_ms INTEGER NOT NULL,
    target_created_at_ms INTEGER NOT NULL,
    terminal TEXT,
    reminders TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (sender, target, prompt, generation)
);
