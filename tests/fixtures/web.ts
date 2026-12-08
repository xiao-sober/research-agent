import type { SearchResult } from '../../src/shared/contracts'

export const originalQuery = '  "SQLite FTS5" lang:en -广告  '

export const results: SearchResult[] = [
  {
    title: 'SQLite FTS5 Extension', url: 'https://www.sqlite.org/fts5.html',
    snippet: 'FTS5 is a SQLite virtual table module that provides full-text search.',
    summary: '', content: '', site_name: 'SQLite', site_icon: null, date: null, rerank_score: 0.8, authority: 2,
  },
  {
    title: 'SQLite Query Language: CREATE VIRTUAL TABLE', url: 'https://www.sqlite.org/lang_createvtab.html',
    snippet: 'Virtual tables present external data and specialized storage through the SQL table interface.',
    summary: '', content: '', site_name: 'SQLite documentation', site_icon: null, date: '2026-01-02T00:00:00Z', rerank_score: 2.9, authority: 4,
  },
]

export const page = {
  title: results[0].title,
  content: '## Overview\n\nFull-text search with SQLite and FTS5.\n\n**保留网页的正文快照。**\n\n[Virtual tables](lang_createvtab.html)\n\n<img src="https://example.test/tracking.png" onerror="alert(1)" />\n',
}
