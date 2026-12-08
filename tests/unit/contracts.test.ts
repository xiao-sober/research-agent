import { test } from 'node:test'
import assert from 'node:assert/strict'
import { QUERY_LIMIT, queryError, webUrl } from '../../src/shared/contracts'

test('search counts Unicode code points and rejects only invalid query input', () => {
  assert.equal(queryError('𠮷'.repeat(QUERY_LIMIT)), undefined)
  assert.match(queryError('𠮷'.repeat(QUERY_LIMIT + 1)) ?? '', /128/)
  assert.match(queryError('　 \t') ?? '', /请输入/)
  assert.equal(queryError('  "多语言搜索" lang:zh  '), undefined)
})

test('web links support relative HTTP(S) destinations and reject unsupported schemes and credentials', () => {
  assert.equal(webUrl('docs.html', 'https://example.org/manual/')?.href, 'https://example.org/manual/docs.html')
  assert.equal(webUrl('https://user:password@example.org/'), undefined)
  assert.equal(webUrl('javascript:alert(1)'), undefined)
  assert.equal(webUrl('file:///C:/Windows/'), undefined)
  assert.equal(webUrl('https://example.org/' + 'x'.repeat(8192)), undefined)
})
