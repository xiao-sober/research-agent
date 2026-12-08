import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inferTask } from '../../src/renderer/task-routing'
import { asksForOtherSources, linkedSearchQuery, researchLinks } from '../../src/shared/linked-research'
import { RESEARCH_LIMIT, researchError } from '../../src/shared/research'
import { longQuestion } from '../fixtures/long-question'

test('a ten-thousand-character question keeps its full text and the strict search mode', () => {
  assert.equal([...longQuestion].length, RESEARCH_LIMIT)
  assert.deepEqual(inferTask(longQuestion, 'auto', false), { kind: 'research', input: longQuestion })
  assert.deepEqual(inferTask(longQuestion, 'auto', true), { kind: 'document-ask', input: longQuestion })
  assert.equal(inferTask(longQuestion, 'search', false).kind, 'search')
  assert.equal(inferTask('搜索' + longQuestion, 'auto', false).kind, 'research')
  assert.equal(researchError('𠮷'.repeat(9999)), undefined)
  assert.equal(researchError('𠮷'.repeat(10_000)), undefined)
  assert.match(researchError('𠮷'.repeat(10_001), '文档问题') ?? '', /文档问题最多 10,000/)
})

test('auto routes an explicitly requested search around a reference link into research', () => {
  const mixed = '搜索和 https://guides.example.org/database 类似的网站，需要公开 SQL 教程。'
  assert.deepEqual(inferTask(mixed, 'auto', false), { kind: 'research', input: mixed })
  assert.equal(inferTask('请先打开 https://example.org，再搜索博物馆开放时间。', 'auto', false).kind, 'research')
  assert.equal(inferTask('搜索 "SQL" https://guides.example.org/database', 'search', false).kind, 'search')
})

test('long linked requests preserve search operators, and source-only requests keep their scope', () => {
  const query = `请读取 https://example.org/start。${'这是背景材料。'.repeat(32)}再找公开数据库教程的其他来源。 lang:zh after:2025-01-01`
  const { text } = researchLinks(query)
  assert.equal(linkedSearchQuery(text), '再找公开数据库教程的其他来源 lang:zh after:2025-01-01')
  assert.equal(asksForOtherSources('只看这页，列出它提到的同类网站'), false)
  assert.equal(asksForOtherSources('从这个网页提取它的搜索功能和类似产品'), false)
})

test('auto dispatch uses one input for raw search, research, links, and document tasks', () => {
  const query = '  "SQLite FTS5" site:sqlite.org  '
  assert.deepEqual(inferTask(query, 'auto', false), { kind: 'search', input: query })
  assert.equal(inferTask('如何处理？ site:docs.python.org', 'auto', false).kind, 'search')
  assert.equal(inferTask('比较两条文档的规则。', 'auto', false).kind, 'research')
  assert.equal(inferTask('什么是 SQLite FTS5', 'auto', false).kind, 'research')
  assert.equal(inferTask('What is a weak ETag', 'auto', false).kind, 'research')
  assert.equal(inferTask('核对 https://example.org 与另一份说明的差异', 'auto', false).kind, 'research')
  assert.deepEqual(inferTask('请读取链接：https://example.org/a?q=x#b', 'auto', false),
    { kind: 'read', input: 'https://example.org/a?q=x#b' })
  assert.deepEqual(inferTask('在文档中检索： 风荷', 'auto', false), { kind: 'document-search', input: '风荷' })
  assert.equal(inferTask('总结这份文档', 'auto', false).kind, 'document-ask')
  assert.equal(inferTask('这个 PDF 的编号是什么', 'auto', false).kind, 'document-ask')
  assert.equal(inferTask('"NOVA-9183"', 'auto', true).kind, 'document-ask')
  assert.equal(inferTask('这份 PDF 的编号是什么？', 'auto', true).kind, 'document-ask')
  assert.equal(inferTask('搜索网页 SQLite', 'auto', true).kind, 'search')
})

test('an explicit choice wins and unsupported link forms stay invalid in read mode', () => {
  assert.deepEqual(inferTask('  https://example.org  ', 'search', true),
    { kind: 'search', input: '  https://example.org  ' })
  assert.deepEqual(inferTask('file:///C:/example.txt', 'read', false), { kind: 'read', input: '' })
  assert.deepEqual(inferTask('https://example.org https://example.net', 'read', false), { kind: 'read', input: '' })
})

test('ambiguous prompts continue the current chat and explicit tools still win', () => {
  assert.equal(inferTask('那它呢', 'auto', false, 'research').kind, 'research')
  assert.equal(inferTask('继续', 'auto', false, 'document-ask').kind, 'document-ask')
  assert.equal(inferTask('继续', 'auto', false).kind, 'search')
  assert.equal(inferTask('搜一下 SQLite', 'auto', false, 'research').kind, 'search')
  assert.equal(inferTask('https://example.org', 'auto', false, 'research').kind, 'read')
  assert.equal(inferTask('继续', 'search', false, 'research').kind, 'search')
})
