export const documentSchema = `
  CREATE TABLE documents (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    format TEXT NOT NULL CHECK (format IN ('txt','md','pdf','image')),
    mime TEXT NOT NULL,
    digest TEXT UNIQUE NOT NULL,
    pages INTEGER NOT NULL CHECK (pages >= 1),
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE document_versions (
    id TEXT PRIMARY KEY NOT NULL,
    document_id TEXT NOT NULL REFERENCES documents(id),
    page_no INTEGER NOT NULL CHECK (page_no >= 1),
    source TEXT NOT NULL CHECK (source IN ('local','ocr')),
    text TEXT NOT NULL
  ) STRICT;

  CREATE TABLE document_pages (
    document_id TEXT NOT NULL REFERENCES documents(id),
    page_no INTEGER NOT NULL CHECK (page_no >= 1),
    version_id TEXT REFERENCES document_versions(id),
    PRIMARY KEY (document_id, page_no)
  ) STRICT;

  CREATE TABLE document_blocks (
    id INTEGER PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents(id),
    page_no INTEGER NOT NULL,
    version_id TEXT NOT NULL REFERENCES document_versions(id),
    start_line INTEGER NOT NULL,
    end_line INTEGER NOT NULL,
    text TEXT NOT NULL
  ) STRICT;
  CREATE INDEX document_blocks_page ON document_blocks(document_id, page_no);

  CREATE VIRTUAL TABLE document_fts USING fts5(text, content='document_blocks', content_rowid='id', tokenize='trigram');
  CREATE TRIGGER document_blocks_insert AFTER INSERT ON document_blocks BEGIN
    INSERT INTO document_fts(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER document_blocks_delete AFTER DELETE ON document_blocks BEGIN
    INSERT INTO document_fts(document_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;

  CREATE TABLE document_ocr (
    id TEXT PRIMARY KEY NOT NULL,
    document_id TEXT NOT NULL,
    page_no INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running','completed','partial','failed','unknown')),
    started_at TEXT NOT NULL,
    finished_at TEXT,
    billed_pages INTEGER,
    receipt_json TEXT,
    issue_json TEXT,
    FOREIGN KEY(document_id, page_no) REFERENCES document_pages(document_id, page_no)
  ) STRICT;
  CREATE INDEX document_ocr_page ON document_ocr(document_id, page_no, started_at DESC);
  CREATE UNIQUE INDEX document_ocr_running ON document_ocr(document_id, page_no) WHERE status = 'running';

  CREATE TABLE document_answers (
    id TEXT PRIMARY KEY NOT NULL,
    query TEXT NOT NULL,
    created_at TEXT NOT NULL,
    record_json TEXT NOT NULL CHECK (json_valid(record_json))
  ) STRICT;
  CREATE INDEX document_answers_date ON document_answers(created_at DESC);
`
