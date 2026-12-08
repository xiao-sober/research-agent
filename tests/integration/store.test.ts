import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { WorkspaceStore } from '../../src/database/store'

test('history cursor loads each saved task once without including research-only snapshots', () => {
  const db = new WorkspaceStore(':memory:')
  try {
    const searches = Array.from({ length: 67 }, (_, index) => db.saveSearch('Task ' + index, []))
    const research = db.createResearch('saved research')
    db.saveSnapshot('https://example.org/hidden', 'Research-only snapshot', 'Fixture', research.id)
    const first = db.historyPage()
    const second = db.historyPage(first.entries.at(-1)!)
    const last = db.historyPage(second.entries.at(-1)!)
    assert.deepEqual([first.entries.length, second.entries.length, last.entries.length], [30, 30, 8])
    assert.deepEqual([first.hasMore, second.hasMore, last.hasMore], [true, true, false])
    assert.deepEqual(new Set([...first.entries, ...second.entries, ...last.entries].map(({ id }) => id)),
      new Set([...searches.map(({ id }) => id), research.id]))
    const page = db.saveSnapshot('https://example.org/Fine_Y%25', '历史资料', 'Fixture')
    assert.deepEqual(db.historyPage(undefined, 'TASK 66').entries.map(({ id }) => id), [searches[66].id])
    assert.deepEqual(db.historyPage(undefined, '历史').entries.map(({ id }) => id), [page.id])
    assert.deepEqual(db.historyPage(undefined, 'fine_y%25').entries.map(({ id }) => id), [page.id])
    assert.equal(db.historyPage(undefined, 'hidden').entries.length, 0)
    assert.equal(db.theme(), 'light')
    db.saveTheme('dark')
    assert.equal(db.theme(), 'dark')
  } finally { db.close() }
})
import { initialSchema } from '../../src/database/migrations/001-initial'
import { researchSchema } from '../../src/database/migrations/002-research'
import { documentSchema } from '../../src/database/migrations/003-documents'
import { newResearch } from '../../src/shared/research'
import { originalQuery, page, results } from '../fixtures/web'

test('a reopened database preserves exact searches, snapshot versions and encrypted bytes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'Research Agent store '))
  const path = join(directory, '工作区.sqlite')
  const store = new WorkspaceStore(path)
  const search = store.saveSearch(originalQuery, results)
  const first = store.saveSnapshot(results[0].url, page.title, page.content)
  const second = store.saveSnapshot(results[0].url, page.title, 'Revised content')
  const empty = store.saveSearch('empty results', [])
  store.saveEncryptedKey(Uint8Array.from([3, 7, 9]))
  store.close()

  const reopened = new WorkspaceStore(path)
  try {
    assert.deepEqual(reopened.search(search.id), search)
    assert.deepEqual(reopened.search(empty.id)?.results, [])
    assert.deepEqual(reopened.snapshot(first.id), first)
    assert.deepEqual(reopened.latestSnapshot(first.url), second)
    assert.equal(reopened.history().length, 4)
    assert.deepEqual(reopened.encryptedKey(), Uint8Array.from([3, 7, 9]))
  } finally {
    reopened.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('migration preserves phase-one data and repairs interrupted research without changing its snapshot', () => {
  const directory = mkdtempSync(join(tmpdir(), 'Research Agent migration '))
  const path = join(directory, '旧数据.sqlite')
  const legacy = new DatabaseSync(path)
  legacy.exec(`${initialSchema} PRAGMA user_version = 1;`)
  legacy.prepare('INSERT INTO searches VALUES (?,?,?,?,?)').run('old', originalQuery, '2026-12-07', 2, JSON.stringify(results))
  legacy.prepare('INSERT INTO snapshots VALUES (?,?,?,?,?)').run('old-page', results[0].url, page.title, page.content, '2026-12-07')
  legacy.close()

  const migrated = new WorkspaceStore(path)
  const record = migrated.createResearch('Check evidence')
  const original = migrated.saveSnapshot(results[0].url, 'Cited edition', 'Cited passage', record.id)
  record.sources.push({ id: 'S1', title: original.title, url: original.url,
    passages: [{ id: 'E1', snapshotId: original.id, text: original.markdown, startLine: 1, endLine: 1 }] })
  migrated.saveResearch(record)
  migrated.saveSnapshot(results[0].url, 'New edition', 'New passage')
  migrated.close()

  const reopened = new WorkspaceStore(path)
  try {
    reopened.interruptResearch()
    assert.equal(reopened.search('old')?.query, originalQuery)
    assert.equal(reopened.snapshot('old-page')?.markdown, page.content)
    assert.equal(reopened.research(record.id)?.status, 'interrupted')
    assert.equal(reopened.researchSnapshot(record.id, original.id)?.markdown, 'Cited passage')
    assert.equal(reopened.latestSnapshot(results[0].url)?.markdown, 'New passage')
  } finally {
    reopened.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('a v3 workspace groups continuations into one chat and keeps citation snapshots scoped to it', () => {
  const directory = mkdtempSync(join(tmpdir(), 'Research Agent conversation migration '))
  const path = join(directory, 'previous.sqlite')
  const legacy = new DatabaseSync(path)
  legacy.exec(`${initialSchema} ${researchSchema} ${documentSchema} PRAGMA user_version = 3;`)
  const previous = newResearch('old-task', '第一条', '2026-12-07T06:00:00.000Z')
  legacy.prepare('INSERT INTO researches VALUES (?, ?, ?, ?, ?)')
    .run(previous.id, previous.query, previous.createdAt, previous.status, JSON.stringify(previous))
  legacy.close()
  const migrated = new WorkspaceStore(path)
  try {
    const original = migrated.saveSnapshot('https://example.org/research', '原文', '第一条引用', previous.id)
    const followups = Array.from({ length: 14 }, (_, index) => migrated.createResearch(`追问 ${index}`, previous.id))
    const separate = migrated.createResearch('独立任务')
    const newest = followups.at(-1)!
    assert.equal(migrated.conversations.root('research', newest.id), previous.id)
    assert.equal(migrated.conversations.root('document-answer', newest.id), undefined)
    const recent = migrated.conversations.page('research', previous.id)
    assert.deepEqual(recent.turns.map(({ id }) => id), followups.slice(-12).map(({ id }) => id))
    assert.equal(recent.hasMore, true)
    assert.deepEqual(migrated.conversations.page('research', previous.id, recent.turns[0].id).turns,
      [previous, ...followups.slice(0, 2)])
    assert.deepEqual(migrated.historyPage(undefined, '追问 4').entries.map(({ id }) => id), [newest.id])
    assert.deepEqual(migrated.historyPage(undefined, '第一条').entries.map(({ id }) => id), [newest.id])
    assert.equal(migrated.history().length, 2)
    assert.equal(migrated.researchSnapshot(newest.id, original.id)?.markdown, '第一条引用')
    assert.equal(migrated.researchSnapshot(separate.id, original.id), undefined)
  } finally {
    migrated.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
