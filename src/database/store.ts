import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { isThemeMode, type HistoryCursor, type HistoryEntry, type HistoryPage, type SearchRecord, type SearchResult, type Snapshot, type ThemeMode } from '../shared/contracts'
import { newResearch, type ResearchRecord, type ResearchStatus } from '../shared/research'
import { initialSchema } from './migrations/001-initial'
import { researchSchema } from './migrations/002-research'
import { documentSchema } from './migrations/003-documents'
import { conversationSchema } from './migrations/004-conversations'
import { ConversationStore } from './conversations'
import { DocumentStore } from './documents'

type SearchRow = { id: string; query: string; created_at: string; results_json: string }
type SnapshotRow = { id: string; url: string; title: string; markdown: string; created_at: string }
type RecentRow = ({ kind: 'search'; id: string; label: string; count: number; created_at: string } |
  { kind: 'page'; id: string; label: string; url: string; created_at: string } |
  { kind: 'research'; id: string; label: string; status: ResearchStatus; created_at: string } |
  { kind: 'document-answer'; id: string; label: string; created_at: string }) & { thread_id: string | null }

const migrations = [initialSchema, researchSchema, documentSchema, conversationSchema]
const historyPageSize = 30

function toSnapshot(row: SnapshotRow): Snapshot {
  return { kind: 'page', id: row.id, url: row.url, title: row.title, markdown: row.markdown, createdAt: row.created_at }
}

export class WorkspaceStore {
  private readonly db: DatabaseSync
  readonly documents: DocumentStore
  readonly conversations: ConversationStore

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL')
    const { user_version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    try {
      if (user_version > migrations.length) throw new Error('Unsupported database version')
      for (let version = user_version; version < migrations.length; version += 1) {
        this.db.exec(`BEGIN IMMEDIATE; ${migrations[version]} PRAGMA user_version = ${version + 1}; COMMIT;`)
      }
    } catch (error) {
      this.db.close()
      throw error
    }
    this.documents = new DocumentStore(this.db)
    this.conversations = new ConversationStore(this.db)
  }

  close() { this.db.close() }

  saveSearch(query: string, results: SearchResult[]): SearchRecord {
    const record: SearchRecord = { kind: 'search', id: randomUUID(), query, results, createdAt: new Date().toISOString() }
    this.db.prepare('INSERT INTO searches VALUES (?, ?, ?, ?, ?)')
      .run(record.id, record.query, record.createdAt, results.length, JSON.stringify(results))
    return record
  }

  saveSnapshot(url: string, title: string, markdown: string, researchId?: string): Snapshot {
    const record: Snapshot = { kind: 'page', id: randomUUID(), url, title, markdown, createdAt: new Date().toISOString() }
    this.db.prepare('INSERT INTO snapshots (id, url, title, markdown, created_at, research_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(record.id, record.url, record.title, record.markdown, record.createdAt, researchId ?? null)
    return record
  }

  search(id: string): SearchRecord | undefined {
    const row = this.db.prepare('SELECT * FROM searches WHERE id = ?').get(id) as SearchRow | undefined
    if (row) return { kind: 'search', id: row.id, query: row.query, results: JSON.parse(row.results_json), createdAt: row.created_at }
  }

  snapshot(id: string): Snapshot | undefined {
    const row = this.db.prepare('SELECT * FROM snapshots WHERE id = ?').get(id) as SnapshotRow | undefined
    if (row) return toSnapshot(row)
  }

  latestSnapshot(url: string): Snapshot | undefined {
    const row = this.db.prepare('SELECT * FROM snapshots WHERE url = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(url) as SnapshotRow | undefined
    if (row) return toSnapshot(row)
  }

  createResearch(query: string, threadId?: string): ResearchRecord {
    const record = newResearch(randomUUID(), query, new Date().toISOString())
    if (threadId) record.threadId = threadId
    this.db.prepare('INSERT INTO researches (id, query, created_at, status, record_json, thread_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(record.id, record.query, record.createdAt, record.status, JSON.stringify(record), threadId ?? null)
    return record
  }

  saveResearch(record: ResearchRecord) {
    this.db.prepare('UPDATE researches SET status = ?, record_json = ? WHERE id = ?')
      .run(record.status, JSON.stringify(record), record.id)
  }

  research(id: string): ResearchRecord | undefined {
    const row = this.db.prepare('SELECT record_json FROM researches WHERE id = ?').get(id) as { record_json: string } | undefined
    if (row) return JSON.parse(row.record_json)
  }

  researchSnapshot(researchId: string, snapshotId: string): Snapshot | undefined {
    const row = this.db.prepare(`SELECT s.* FROM snapshots s JOIN researches owner ON owner.id = s.research_id
      JOIN researches turn ON turn.id = ? WHERE s.id = ? AND coalesce(owner.thread_id, owner.id) = coalesce(turn.thread_id, turn.id)`)
      .get(researchId, snapshotId) as SnapshotRow | undefined
    if (row) return toSnapshot(row)
  }

  interruptResearch() {
    this.db.prepare(`UPDATE researches SET status = 'interrupted',
      record_json = json_set(record_json, '$.status', 'interrupted', '$.finishedAt', ?) WHERE status = 'running'`)
      .run(new Date().toISOString())
  }

  history() { return this.historyPage().entries }

  historyPage(before?: HistoryCursor, term = ''): HistoryPage {
    const rows = this.db.prepare(`
      WITH turns(kind, id, query, created_at, status, root, sequence) AS (
        SELECT 'research', id, query, created_at, status, coalesce(thread_id, id), rowid FROM researches
        UNION ALL
        SELECT 'document-answer', id, query, created_at, NULL, coalesce(thread_id, id), rowid FROM document_answers
      ), grouped AS (
        SELECT *, row_number() OVER (PARTITION BY kind, root ORDER BY sequence DESC) AS position,
          max(instr(lower(query), $term)) OVER (PARTITION BY kind, root) AS matched
        FROM turns
      ), history(kind, id, label, created_at, count, url, status, thread_id, matched) AS (
        SELECT 'search', id, query, created_at, result_count, NULL, NULL, NULL, instr(lower(query), $term) FROM searches
        UNION ALL
        SELECT 'page', id, title, created_at, NULL, url, NULL, NULL,
          max(instr(lower(title), $term), instr(lower(url), $term)) FROM snapshots WHERE research_id IS NULL
        UNION ALL
        SELECT g.kind, g.id, first.query, g.created_at, NULL, NULL, g.status, nullif(g.root, g.id), g.matched
        FROM grouped g JOIN turns first ON first.kind = g.kind AND first.id = g.root WHERE g.position = 1
      )
      SELECT * FROM history
      WHERE ($date IS NULL OR created_at < $date OR
        (created_at = $date AND (kind > $kind OR (kind = $kind AND id < $id))))
        AND ($term = '' OR matched > 0)
      ORDER BY created_at DESC, kind, id DESC LIMIT $limit
    `).all({ date: before?.createdAt ?? null, kind: before?.kind ?? null, id: before?.id ?? null,
      term: term.toLowerCase(), limit: historyPageSize + 1 }) as RecentRow[]
    const entries: HistoryEntry[] = rows.slice(0, historyPageSize).map((row) => {
      const common = { id: row.id, createdAt: row.created_at, ...(row.thread_id ? { threadId: row.thread_id } : {}) }
      switch (row.kind) {
        case 'search': return { ...common, kind: row.kind, query: row.label, count: row.count }
        case 'page': return { ...common, kind: row.kind, title: row.label, url: row.url }
        case 'research': return { ...common, kind: row.kind, query: row.label, status: row.status }
        case 'document-answer': return { ...common, kind: row.kind, query: row.label }
      }
    })
    return { entries, hasMore: rows.length > historyPageSize }
  }

  theme(): ThemeMode {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'theme'").get() as { value: Uint8Array } | undefined
    const theme = row && Buffer.from(row.value).toString('utf8')
    return isThemeMode(theme) ? theme : 'light'
  }

  saveTheme(theme: ThemeMode) {
    this.db.prepare("INSERT INTO settings VALUES ('theme', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(Buffer.from(theme, 'utf8'))
  }

  encryptedKey(): Uint8Array | undefined {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'deepseek-key'").get() as { value: Uint8Array } | undefined
    return row?.value
  }

  saveEncryptedKey(value: Uint8Array) {
    this.db.prepare("INSERT INTO settings VALUES ('deepseek-key', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(value)
  }

  rotateEncryptedKey(expected: Uint8Array, value: Uint8Array) {
    this.db.prepare("UPDATE settings SET value = ? WHERE key = 'deepseek-key' AND value = ?").run(value, expected)
  }
}
