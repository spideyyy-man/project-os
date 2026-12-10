CREATE TABLE palace_worlds (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
    description TEXT NOT NULL CHECK(length(description) <= 1000),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
