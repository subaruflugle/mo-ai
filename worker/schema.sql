-- D1 schema for per-user daily usage (apply once: wrangler d1 execute mo-ai-usage --remote --file=schema.sql)
CREATE TABLE IF NOT EXISTS usage (
  uid   TEXT    NOT NULL,
  model TEXT    NOT NULL,
  day   TEXT    NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (uid, model, day)
);
CREATE INDEX IF NOT EXISTS usage_day ON usage(day);
