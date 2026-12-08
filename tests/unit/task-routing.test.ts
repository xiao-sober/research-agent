import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inferTask } from '../../src/renderer/task-routing'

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
