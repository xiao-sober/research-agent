import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findPassages } from '../../src/evidence/passages'
import { validateAnswer } from '../../src/evidence/citations'
import type { ResearchSource } from '../../src/shared/research'

test('selects verbatim paragraph spans with one-based Markdown line locations', () => {
  const markdown = '# FTS5\r\n\r\nOverview.\r\n\r\n## Trigram\r\n\r\nUnicode substrings under three characters do not match.\r\nThe index only stores trigrams.'
  const passages = findPassages(markdown, 'Unicode substrings trigrams', 'trigram behavior')
  assert.deepEqual(passages[0], { startLine: 7, endLine: 8, text: markdown.split('\r\n').slice(6).join('\n') })
})

test('keeps supported citations and rejects unknown IDs, mismatched quotes and unsupported claims', () => {
  const sources: ResearchSource[] = [{ id: 'S1', title: 'A', url: 'https://example.org/',
    passages: [{ id: 'E1', snapshotId: 'first', startLine: 2, endLine: 3, text: 'short words\n go here' }] }]
  const answer = validateAnswer(JSON.stringify({ findings: [
    { text: 'Valid claim', citations: [{ id: 'E1', quote: 'short words go here' }, { id: 'E99' }] },
    { text: 'Invented quote', citations: [{ id: 'E1', quote: 'invented' }] },
    { text: 'Uncited claim', citations: [] },
  ], unresolved: [] }), sources)
  assert.deepEqual(answer.findings, [{ text: 'Valid claim', citations: [{ id: 'E1', quote: 'short words go here' }] }])
  assert.equal(answer.unresolved.length, 1)
})
