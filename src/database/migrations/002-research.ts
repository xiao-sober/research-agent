export const researchSchema = `
  CREATE TABLE researches (
    id TEXT PRIMARY KEY NOT NULL,
    query TEXT NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'partial', 'failed', 'cancelled', 'interrupted')),
    record_json TEXT NOT NULL CHECK (json_valid(record_json))
  ) STRICT;

  ALTER TABLE snapshots ADD COLUMN research_id TEXT REFERENCES researches(id);
  CREATE INDEX researches_date ON researches (created_at DESC);
  CREATE INDEX snapshots_research ON snapshots (research_id);
`
