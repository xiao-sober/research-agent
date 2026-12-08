import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AppError, DeepSeekWeb, retryWebRead } from '../../src/providers/deepseek/web'
import type { Issue } from '../../src/shared/contracts'
import { originalQuery, page, results } from '../fixtures/web'

const signal = () => new AbortController().signal

test('direct web reads retry a temporary response once and preserve the original request', async () => {
  let attempts = 0
  const web = new DeepSeekWeb(async (_url, init) => {
    assert.equal(JSON.parse(String(init.body)).query, '  SQLite FTS5  ')
    if (++attempts === 1) return new Response(null, { status: 504, headers: { 'Retry-After': '0' } })
    return Response.json({ results: [] })
  })
  const requestSignal = signal()
  await retryWebRead(requestSignal, (timeoutMs) => web.search('  SQLite FTS5  ', 'fixture', requestSignal, 20, {}, timeoutMs))
  assert.equal(attempts, 2)
})

function hasIssue(code: Issue['code'], status?: number) {
  return (error: unknown) => error instanceof AppError && error.issue.code === code && error.issue.status === status
}

test('Search sends the original query and returns service order even when scores disagree', async () => {
  const provider = new DeepSeekWeb(async (url, init) => {
    assert.equal(url, 'https://api.deepseek.com/v1/tools/search')
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture')
    assert.deepEqual(JSON.parse(String(init.body)), { query: originalQuery, count: 20, need_content: false })
    return Response.json({ results })
  })
  assert.deepEqual(await provider.search(originalQuery, 'fixture', signal()), results)
})

test('Search treats a 200 with no matches as a valid result', async () => {
  const provider = new DeepSeekWeb(async () => Response.json({ results: [] }))
  assert.deepEqual(await provider.search('some search', 'fixture', signal()), [])
})

test('Fetch sends one URL and requires usable Markdown', async () => {
  const provider = new DeepSeekWeb(async (url, init) => {
    assert.equal(url, 'https://api.deepseek.com/v1/tools/fetch')
    assert.deepEqual(JSON.parse(String(init.body)), { url: results[0].url })
    return Response.json(page)
  })
  assert.deepEqual(await provider.read(results[0].url, 'fixture', signal()), page)
  const empty = new DeepSeekWeb(async () => Response.json({ title: '', content: '  ' }))
  await assert.rejects(empty.read(results[0].url, 'fixture', signal()), hasIssue('unavailable'))
})

for (const [status, code] of [[401, 'authentication'], [402, 'balance'], [403, 'restricted'], [404, 'unavailable'], [429, 'rate-limit'], [504, 'timeout']] as const) {
  test(`Fetch surfaces HTTP ${status} as ${code}`, async () => {
    const provider = new DeepSeekWeb(async () => new Response(null, { status }))
    await assert.rejects(provider.read(results[0].url, 'fixture', signal()), hasIssue(code, status))
  })
}

test('Provider reports malformed responses and connection errors separately', async () => {
  const malformed = new DeepSeekWeb(async () => new Response('not-json'))
  const failed = new DeepSeekWeb(async () => { throw new TypeError('network') })
  await assert.rejects(malformed.search('example', 'fixture', signal()), hasIssue('provider'))
  await assert.rejects(failed.search('example', 'fixture', signal()), hasIssue('network'))
})

test('Cancellation stops the active provider request', async () => {
  const provider = new DeepSeekWeb(async (_url, init) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
  }))
  const controller = new AbortController()
  const operation = provider.search('example', 'fixture', controller.signal)
  controller.abort()
  await assert.rejects(operation, hasIssue('cancelled'))
})
