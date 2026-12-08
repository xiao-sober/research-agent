export const conversationSchema = `
  ALTER TABLE researches ADD COLUMN thread_id TEXT REFERENCES researches(id);
  ALTER TABLE document_answers ADD COLUMN thread_id TEXT REFERENCES document_answers(id);
  CREATE INDEX research_thread ON researches (coalesce(thread_id, id), created_at DESC, id DESC);
  CREATE INDEX document_answer_thread ON document_answers (coalesce(thread_id, id), created_at DESC, id DESC);
`
