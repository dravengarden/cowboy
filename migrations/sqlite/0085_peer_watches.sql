CREATE TABLE peer_watches (
    sender TEXT NOT NULL,
    target TEXT NOT NULL,
    prompt TEXT NOT NULL,
    owner TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('submit', 'create')),
    started_at_ms INTEGER NOT NULL,
    generation TEXT NOT NULL,
    PRIMARY KEY (sender, target, prompt, generation)
);
