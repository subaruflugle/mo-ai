-- D1 schema for accounts and per-account daily usage.
-- The Worker also creates these on first use, so applying it by hand is optional:
--   wrangler d1 execute mo-ai-usage --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS usage (
  uid   TEXT    NOT NULL,   -- account username, or 'ip:<hash>' for the per-network ceiling
  model TEXT    NOT NULL,   -- model id, or '*' for the per-account message count
  day   TEXT    NOT NULL,   -- UTC day, YYYY-MM-DD
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (uid, model, day)
);
CREATE INDEX IF NOT EXISTS usage_day ON usage(day);

-- Accounts: only a PBKDF2-SHA256 digest with its own salt is stored, never the password.
CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY,  -- lowercase
  name     TEXT NOT NULL,
  salt     TEXT NOT NULL,
  hash     TEXT NOT NULL,
  created  TEXT NOT NULL
);

-- Sign-in sessions. token = SHA-256 of the bearer token the app holds.
CREATE TABLE IF NOT EXISTS sessions (
  token    TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  admin    INTEGER NOT NULL DEFAULT 0,
  created  TEXT NOT NULL,
  expires  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(username);

-- One row per message the user sends, so several models answering the same message
-- (and the merge that follows) count as one message. img = a picture was drawn for it.
CREATE TABLE IF NOT EXISTS turns (
  username TEXT    NOT NULL,
  turn     TEXT    NOT NULL,
  day      TEXT    NOT NULL,
  img      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (username, turn)
);
