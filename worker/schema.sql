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

-- Connectors: one row per account and kind. secret is the AES-256-GCM ciphertext of that
-- account's own token (iv.ciphertext, base64); keyid says which key sealed it: 'secret'
-- (the Worker secret CONNECTOR_KEY) or 'db' (the generated key kept in settings).
CREATE TABLE IF NOT EXISTS connectors (
  username TEXT NOT NULL,
  kind     TEXT NOT NULL,          -- 'github'
  secret   TEXT NOT NULL,
  keyid    TEXT NOT NULL DEFAULT 'db',
  login    TEXT NOT NULL DEFAULT '',
  created  TEXT NOT NULL,
  updated  TEXT NOT NULL,
  PRIMARY KEY (username, kind)
);

-- Server-side settings: currently only the generated connector key used when the Worker has
-- no CONNECTOR_KEY secret.
CREATE TABLE IF NOT EXISTS settings (
  name  TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Pending GitHub OAuth flows: the state value ties the consent round trip to one account.
CREATE TABLE IF NOT EXISTS gh_states (
  state    TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  created  TEXT NOT NULL,
  expires  TEXT NOT NULL
);
