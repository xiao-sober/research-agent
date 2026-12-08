export const initialSchema = `
  CREATE TABLE searches (
    id TEXT PRIMARY KEY NOT NULL,
    query TEXT NOT NULL,
    created_at TEXT NOT NULL,
    result_count INTEGER NOT NULL CHECK (result_count >= 0),
    results_json TEXT NOT NULL CHECK (json_valid(results_json))
  ) STRICT;

  CREATE TABLE snapshots (
    id TEXT PRIMARY KEY NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    markdown TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE INDEX snapshots_url_date ON snapshots (url, created_at DESC);
  CREATE INDEX snapshots_date ON snapshots (created_at DESC);
  CREATE INDEX searches_date ON searches (created_at DESC);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY NOT NULL,
    value BLOB NOT NULL
  ) STRICT;
`
