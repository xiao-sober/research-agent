import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { documentBlocks, documentKeywords, indexPhrase } from '../documents/text'
import { questionFocuses } from '../shared/long-question'
import type { Issue } from '../shared/contracts'
import type { DocumentAnswer, DocumentEvidence, DocumentFormat, DocumentPage, DocumentScope, LocalDocument, OcrAttempt, OcrState, TextSource } from '../shared/documents'

type DocumentRow = { id: string; name: string; format: DocumentFormat; mime: string; digest: string; pages: number; created_at: string; indexed: number }
type VersionRow = { id: string; source: TextSource; text: string }
type OcrRow = { id: string; status: OcrState; started_at: string; finished_at: string | null; billed_pages: number | null;
  receipt_json: string | null; issue_json: string | null }
type HitRow = { id: number; doc: string; name: string; format: DocumentFormat; page_no: number; version_id: string;
  start_line: number; end_line: number; text: string; source: TextSource }
type Import = { name: string; format: DocumentFormat; mime: string; digest: string; pages: string[] }
type Receipt = { id: string; page_count: number; pages: { index: number; text: string; finish_reason: 'stop' | 'length' }[] }

const listSql = `SELECT d.*, (SELECT count(*) FROM document_pages p WHERE p.document_id = d.id AND p.version_id IS NOT NULL) AS indexed FROM documents d`
const hitFields = `SELECT b.id, b.document_id AS doc, d.name, d.format, b.page_no, b.version_id, b.start_line, b.end_line, b.text, v.source`
const hitTables = `JOIN documents d ON b.document_id = d.id JOIN document_versions v ON b.version_id = v.id`
const scopeFilter = '(? IS NULL OR b.document_id IN (SELECT value FROM json_each(?)))'
export const evidenceLimit = (focuses: string[]) => focuses.length ? 24 : 12

function scopeJson(scope: DocumentScope | undefined) {
  return scope === undefined ? null : JSON.stringify(typeof scope === 'string' ? [scope] : scope)
}

function metadata(row: DocumentRow): LocalDocument {
  return { id: row.id, name: row.name, format: row.format, pages: row.pages, indexedPages: row.indexed, createdAt: row.created_at }
}

function ocrStatus(row: OcrRow): OcrAttempt {
  return { id: row.id, status: row.status, startedAt: row.started_at, finishedAt: row.finished_at ?? undefined,
    pagesBilled: row.billed_pages ?? undefined, providerId: row.receipt_json ? (JSON.parse(row.receipt_json) as Receipt).id : undefined,
    issue: row.issue_json ? JSON.parse(row.issue_json) : undefined }
}

function hit(row: HitRow): DocumentEvidence {
  return { id: `D${row.id}`, name: row.name, documentId: row.doc, format: row.format, page: row.page_no, version: row.version_id,
    startLine: row.start_line, endLine: row.end_line, text: row.text, source: row.source }
}

export class DocumentStore {
  constructor(private readonly db: DatabaseSync) {}

  list() {
    return (this.db.prepare(`${listSql} ORDER BY d.created_at DESC, d.rowid DESC`).all() as DocumentRow[]).map(metadata)
  }

  getByDigest(digest: string) {
    const row = this.db.prepare(`${listSql} WHERE digest = ?`).get(digest) as DocumentRow | undefined
    if (row) return metadata(row)
  }

  file(id: string) {
    const row = this.db.prepare(`${listSql} WHERE id = ?`).get(id) as DocumentRow | undefined
    if (row) return { ...metadata(row), digest: row.digest, mime: row.mime }
  }

  insert(data: Import): LocalDocument {
    const id = randomUUID()
    return this.transaction(() => {
      const now = new Date().toISOString()
      this.db.prepare('INSERT INTO documents VALUES (?,?,?,?,?,?,?)').run(id, data.name, data.format, data.mime, data.digest, data.pages.length, now)
      const addPage = this.db.prepare('INSERT INTO document_pages VALUES (?, ?, NULL)')
      for (const [index, text] of data.pages.entries()) {
        addPage.run(id, index + 1)
        if (text.trim()) this.indexPage(id, index + 1, text, 'local')
      }
      return { id, name: data.name, format: data.format, pages: data.pages.length,
        indexedPages: data.pages.filter((text) => text.trim()).length, createdAt: now }
    })
  }

  page(id: string, page: number, requestedVersion?: string): DocumentPage | undefined {
    const file = this.db.prepare(`${listSql} WHERE id = ?`).get(id) as DocumentRow | undefined
    if (!file || page < 1 || page > file.pages) return
    const ref = this.db.prepare('SELECT version_id FROM document_pages WHERE document_id = ? AND page_no = ?')
      .get(id, page) as { version_id: string | null }
    const versionId = requestedVersion ?? ref.version_id
    const version = versionId ? this.db.prepare('SELECT id, source, text FROM document_versions WHERE id = ? AND document_id = ? AND page_no = ?')
      .get(versionId, id, page) as VersionRow | undefined : undefined
    if (requestedVersion && !version) return
    const last = this.db.prepare('SELECT * FROM document_ocr WHERE document_id = ? AND page_no = ? ORDER BY started_at DESC, rowid DESC LIMIT 1')
      .get(id, page) as OcrRow | undefined
    return { document: metadata(file), page, version: version?.id, text: version?.text ?? '', source: version?.source,
      lastOcr: last ? ocrStatus(last) : undefined, isHistorical: !!requestedVersion && requestedVersion !== ref.version_id }
  }

  startOcr(id: string, page: number) {
    const attempt = randomUUID()
    this.db.prepare(`INSERT INTO document_ocr (id, document_id, page_no, status, started_at) VALUES (?, ?, ?, 'running', ?)`)
      .run(attempt, id, page, new Date().toISOString())
    return attempt
  }

  finishOcr(id: string, page: number, attempt: string, text: string, receipt: Receipt) {
    this.transaction(() => {
      if (text.trim()) this.indexPage(id, page, text, 'ocr')
      this.db.prepare('UPDATE document_ocr SET status = ?, finished_at = ?, billed_pages = ?, receipt_json = ? WHERE id = ?')
        .run(receipt.pages[0].finish_reason === 'length' ? 'partial' : 'completed', new Date().toISOString(), receipt.page_count,
          JSON.stringify(receipt), attempt)
    })
  }

  failOcr(attempt: string, issue: Issue, uncertain: boolean) {
    this.db.prepare('UPDATE document_ocr SET status = ?, finished_at = ?, issue_json = ? WHERE id = ?')
      .run(uncertain ? 'unknown' : 'failed', new Date().toISOString(), JSON.stringify(issue), attempt)
  }

  interruptOcr() {
    this.db.prepare("UPDATE document_ocr SET status = 'unknown', finished_at = ? WHERE status = 'running'").run(new Date().toISOString())
  }

  search(phrase: string, scope?: DocumentScope) {
    return ([...phrase].length >= 3 ? this.fts([phrase], scope, 60) : this.substrings([phrase], scope, 60)).map(hit)
  }

  evidence(question: string, scope?: DocumentScope, focuses = questionFocuses(question)): DocumentEvidence[] {
    if (!focuses.length) return this.rankedEvidence(question, scope)
    const limit = evidenceLimit(focuses)
    const byFocus = focuses.map((focus) => this.rankedEvidence(focus, scope))
    const selected = new Map<string, DocumentEvidence>()
    for (let rank = 0; rank < Math.max(...byFocus.map((hits) => hits.length)); rank += 1) {
      for (const hits of byFocus) {
        const item = hits[rank]
        if (!item) continue
        selected.set(item.id, item)
        if (selected.size >= limit) return [...selected.values()]
      }
    }
    for (const item of this.rankedEvidence(question, scope)) {
      selected.set(item.id, item)
      if (selected.size >= limit) break
    }
    return [...selected.values()]
  }

  private rankedEvidence(question: string, scope?: DocumentScope): DocumentEvidence[] {
    const terms = documentKeywords(question)
    if (!terms.length) return []
    const indexed = this.fts(terms.filter((term) => [...term].length >= 3), scope, 60)
    const literal = this.substrings(terms.filter((term) => [...term].length < 3), scope, 60)
    const found = new Map([...indexed, ...literal].map((row) => [row.id, row]))
    const score = (text: string) => terms.reduce((total, term) => total + (text.includes(term) ? [...term].length : 0), 0)
    const ranked = [...found.values()].map((row) => ({ row, score: score(row.text.toLowerCase()) }))
      .sort((a, b) => b.score - a.score || a.row.id - b.row.id)
    const counts = new Map<string, number>()
    const selected = ranked.filter(({ row }) => {
      const n = counts.get(row.doc) ?? 0
      counts.set(row.doc, n + 1)
      return n < (typeof scope === 'string' ? 12 : 5)
    })
    return selected.slice(0, 12).map(({ row }) => hit(row))
  }

  saveAnswer(answer: DocumentAnswer) {
    this.db.prepare('INSERT INTO document_answers (id, query, created_at, record_json, thread_id) VALUES (?, ?, ?, ?, ?)')
      .run(answer.id, answer.query, answer.createdAt, JSON.stringify(answer), answer.threadId ?? null)
  }

  answer(id: string): DocumentAnswer | undefined {
    const row = this.db.prepare('SELECT record_json FROM document_answers WHERE id = ?').get(id) as { record_json: string } | undefined
    if (row) return JSON.parse(row.record_json)
  }

  private fts(terms: string[], scope: DocumentScope | undefined, limit: number) {
    if (!terms.length) return []
    const scopeParam = scopeJson(scope)
    return this.db.prepare(`${hitFields} FROM document_fts JOIN document_blocks b ON b.id = document_fts.rowid ${hitTables}
      WHERE document_fts MATCH ? AND ${scopeFilter}
      ORDER BY bm25(document_fts), b.id LIMIT ?`)
      .all(terms.map(indexPhrase).join(' OR '), scopeParam, scopeParam, limit) as HitRow[]
  }

  private substrings(terms: string[], scope: DocumentScope | undefined, limit: number) {
    if (!terms.length) return []
    const scopeParam = scopeJson(scope)
    return this.db.prepare(`${hitFields} FROM document_blocks b ${hitTables}
      WHERE ${scopeFilter} AND EXISTS (SELECT 1 FROM json_each(?) q WHERE instr(lower(b.text), lower(q.value)) > 0)
      ORDER BY b.document_id, b.page_no, b.start_line, b.id LIMIT ?`)
      .all(scopeParam, scopeParam, JSON.stringify(terms), limit) as HitRow[]
  }

  private indexPage(id: string, page: number, text: string, source: TextSource) {
    const version = randomUUID()
    this.db.prepare('INSERT INTO document_versions VALUES (?, ?, ?, ?, ?)').run(version, id, page, source, text)
    this.db.prepare('DELETE FROM document_blocks WHERE document_id = ? AND page_no = ?').run(id, page)
    const insert = this.db.prepare('INSERT INTO document_blocks (document_id, page_no, version_id, start_line, end_line, text) VALUES (?, ?, ?, ?, ?, ?)')
    for (const block of documentBlocks(text)) insert.run(id, page, version, block.startLine, block.endLine, block.text)
    this.db.prepare('UPDATE document_pages SET version_id = ? WHERE document_id = ? AND page_no = ?').run(version, id, page)
  }

  private transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
