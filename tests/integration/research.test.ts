import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ResearchRun } from '../../src/agent/research-run'
import { WorkspaceStore } from '../../src/database/store'
import { AppError, type FetchTransport } from '../../src/providers/deepseek/client'
import { DeepSeekFlash, type FlashResponse } from '../../src/providers/deepseek/flash'
import { DeepSeekWeb } from '../../src/providers/deepseek/web'
import { finalRound, firstSource, firstText, fixturePages, gap, modelRounds, question, secondSource, secondText, supplement } from '../fixtures/research'
import { flashEvents } from '../fixtures/flash-stream'
import { archiveScope, closingQuestion, longQuestion, openingQuestion } from '../fixtures/long-question'

test('long research keeps its original question for the first plan and answer and preserves later search constraints', async () => {
  const store = new WorkspaceStore(':memory:')
  const record = store.createResearch(longQuestion)
  const searchQuery = `OMEGA-CHECK ${archiveScope}`
  const received: { question: string; setup: Record<string, unknown> }[] = []
  const queries: string[] = []
  const rounds: FlashResponse[] = [{ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null,
    reasoning_content: 'fixture planning handoff', tool_calls: [{ id: 'long-search', type: 'function', function: {
      name: 'search_web', arguments: JSON.stringify({ query: searchQuery, gap: '核实末尾的交接代号' }),
    } }],
  } }] }, modelRounds[0], modelRounds[3]]
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async (query, _key, _signal, _count, options) => {
        queries.push(query)
        assert.equal(options?.originalQuestion, undefined)
        return [firstSource]
      },
      read: async () => ({ title: firstSource.title, content: 'OMEGA-CHECK 交接代号为 RIVER-7428。' }),
    }, {
      plan: async (messages) => {
        assert.equal(messages[3]?.role === 'assistant' ? messages[3].reasoning_content : undefined,
          received.length ? 'fixture planning handoff' : undefined)
        received.push({ question: messages[1].content ?? '', setup: JSON.parse((messages[2].content ?? '').split('\n')[1]) })
        return rounds.shift()!
      },
      write: async (messages, _key, _signal, _mode, _publish, focusCount) => {
        const payload = JSON.parse(messages[1].content ?? '{}')
        assert.equal(payload.question, longQuestion)
        assert.equal(focusCount, 2)
        return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
          findings: [{ text: '交接代号为 RIVER-7428。', citations: [{ id: payload.evidence[0].id }] }], unresolved: ['审批代号待核查'],
        }) } }] }
      },
    }, {
      checkpoint: (state) => store.saveResearch(state), snapshot: (url, title, content) => store.saveSnapshot(url, title, content, record.id),
    }).run()
    assert.deepEqual(queries, [searchQuery])
    assert.equal(received[0].question, longQuestion)
    assert.deepEqual(received[1].setup.focuses, [openingQuestion, closingQuestion])
    assert.deepEqual(received[1].setup.searchOperators, archiveScope.split(' '))
    assert.ok(received[1].question.length < 2500 && received[1].question.endsWith(closingQuestion))
    assert.equal(store.research(record.id)?.query, longQuestion)
    assert.equal(record.answer?.findings[0].citations.length, 1)
  } finally { store.close() }
})

test('Flash reads, requests a gap search, reads again and writes a grounded answer with preserved protocol fields', async () => {
  const store = new WorkspaceStore(':memory:')
  const record = store.createResearch(question)
  const captured: { url: string; body: Record<string, unknown> }[] = []
  let planIndex = 0
  const transport: FetchTransport = async (url, options) => {
    const body = JSON.parse(String(options.body))
    captured.push({ url, body })
    if (url.endsWith('/search')) return Response.json({ results: [body.query === supplement ? secondSource : firstSource] })
    if (url.endsWith('/fetch')) return Response.json(fixturePages[body.url])
    if (body.tools) return Response.json(modelRounds[planIndex++])
    const { start, end } = flashEvents(finalRound, 35)
    return new Response(start + end, { headers: { 'content-type': 'text/event-stream' } })
  }
  try {
    const task = new ResearchRun(record, 'fixture', new AbortController().signal,
      new DeepSeekWeb(transport), new DeepSeekFlash(transport), {
        checkpoint: (state) => store.saveResearch(state),
        snapshot: (url, title, content) => store.saveSnapshot(url, title, content, record.id),
      })
    await task.run()
    const saved = store.research(record.id)!
    assert.equal(saved.status, 'completed')
    assert.deepEqual(saved.steps.flatMap((step) => 'query' in step ? [step.query] : []), [question, supplement])
    assert.deepEqual(saved.steps.flatMap((step) => step.kind === 'supplement' ? [step.goal] : []), [gap])
    assert.equal(saved.sources.length, 2)
    assert.equal(saved.usage.searchSuccesses, 2)
    assert.equal(saved.usage.fetchSuccesses, 2)
    assert.equal(saved.usage.flashAttempts, 5)
    assert.equal(saved.usage.inputTokens, 500)
    assert.deepEqual(saved.answer?.findings.map((finding) => finding.citations[0].id), ['E1', 'E3'])
    for (const source of saved.sources) {
      const passage = source.passages[0]
      assert.equal(passage.startLine, 3)
      assert.ok(store.researchSnapshot(record.id, passage.snapshotId)?.markdown.includes(passage.text))
      assert.equal(store.researchSnapshot('wrong task', passage.snapshotId), undefined)
    }
    const calls = captured.filter((entry) => entry.url.endsWith('/chat/completions')).map(({ body }) => body)
    assert.ok(calls.every((body) => body.model === 'deepseek-flash'))
    assert.deepEqual(calls[0].thinking, { type: 'enabled' })
    assert.deepEqual(calls[4].thinking, { type: 'enabled' })
    assert.equal(calls[4].reasoning_effort, 'low')
    assert.deepEqual(calls[4].response_format, { type: 'json_object' })
    assert.equal(calls[0].stream, false)
    assert.equal(calls[4].stream, true)
    assert.deepEqual(calls[4].stream_options, { include_usage: true })
    assert.match(JSON.stringify(calls[2].messages), /synthetic protocol fixture 1/)
    assert.match(JSON.stringify(calls[2].messages), /tool_call_id":"call-1/)
    assert.doesNotMatch(JSON.stringify(saved), /synthetic protocol fixture/)
    assert.doesNotMatch(JSON.stringify(calls[4]), /synthetic protocol fixture/)
    assert.equal(store.history().length, 1)
  } finally { store.close() }
})

test('bounded rate-limit retry and cancellation preserve the research checkpoint', async () => {
  const store = new WorkspaceStore(':memory:')
  const record = store.createResearch(question)
  const controller = new AbortController()
  let count = 0
  try {
    await new ResearchRun(record, 'fixture', controller.signal, {
      search: async () => {
        if (++count === 1) throw new AppError({ code: 'rate-limit', message: 'fixture', status: 429 }, 0)
        return [firstSource]
      },
      read: async () => { throw new Error('unreachable') },
    }, {
      plan: async () => { controller.abort(); throw new Error('cancelled fixture') },
      write: async () => { throw new Error('unreachable') },
    }, { checkpoint: (state) => store.saveResearch(state), snapshot: () => { throw new Error('unreachable') } }).run()
    const saved = store.research(record.id)!
    assert.equal(saved.status, 'cancelled')
    assert.equal(saved.usage.searchAttempts, 2)
    assert.equal(saved.usage.searchSuccesses, 1)
    assert.equal(saved.steps[0].kind, 'search')
  } finally { store.close() }
})

test('a tool-free planning response starts from a supplied Markdown link and searches for other sources', async () => {
  const store = new WorkspaceStore(':memory:')
  const provided = 'https://guides.example.org/reference.html'
  const additional = 'https://docs.example.net/reference.html'
  const topic = '找一下类似的网站，提供可公开查阅的数据库文档。'
  const record = store.createResearch(`[${provided}](${provided})\n${topic}`)
  const readUrls: string[] = []
  const queries: string[] = []
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async (query) => {
        queries.push(query)
        return [{ ...firstSource, url: provided }, { ...secondSource, url: additional }]
      },
      read: async (url) => {
        readUrls.push(url)
        if (url === provided) throw new AppError({ code: 'unavailable', status: 404, message: 'Fixture unavailable' })
        return { title: 'Database documentation', content: '# Database documentation\n\nThis guide contains a public SQL language reference.' }
      },
    }, {
      plan: async (messages) => {
        const setup = JSON.parse((messages[2].content ?? '').split('\n')[1])
        assert.deepEqual(setup.userLinks.map(({ url }: { url: string }) => url), [provided])
        return modelRounds[3]
      },
      write: async (messages) => {
        const { evidence } = JSON.parse(messages[1].content ?? '{}')
        assert.equal(evidence[0].url, additional)
        return {
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
            findings: [{ text: '该站点提供公开 SQL 语言参考。', citations: [{ id: evidence[0].id }] }], unresolved: [],
          }) } }],
        }
      },
    }, {
      checkpoint: (state) => store.saveResearch(state),
      snapshot: (url, title, content) => store.saveSnapshot(url, title, content, record.id),
    }).run()
    assert.deepEqual(readUrls, [provided, additional])
    assert.deepEqual(queries, [topic])
    assert.equal(record.status, 'completed')
    assert.equal(record.steps.find((step) => step.kind === 'read')?.issue?.code, 'unavailable')
    const passage = record.sources[0].passages[0]
    assert.equal(record.answer?.findings[0].citations[0].id, passage.id)
    assert.equal(store.researchSnapshot(record.id, passage.snapshotId)?.url, additional)
  } finally { store.close() }
})

test('a linked research run still searches alternatives after Flash reads the link and ends planning', async (context) => {
  const provided = 'https://guides.example.org/database'
  const additional = 'https://docs.example.net/sql'
  const topic = '再找提供公开 SQL 教程的类似网站。'
  const readProvided: FlashResponse = { choices: [{ finish_reason: 'tool_calls', message: {
    role: 'assistant', content: null, tool_calls: [{ id: 'linked-read', type: 'function', function: {
      name: 'read_web', arguments: JSON.stringify({ sourceId: 'S1', focus: 'SQL 教程' }),
    } }],
  } }] }
  const alreadySearched: FlashResponse = { choices: [{ finish_reason: 'tool_calls', message: {
    role: 'assistant', content: null, tool_calls: [{ id: 'alternative-search', type: 'function', function: {
      name: 'search_web', arguments: JSON.stringify({ query: 'public SQL guides', gap: '查找其他 SQL 教程' }),
    } }, { id: 'alternative-read', type: 'function', function: {
      name: 'read_public_url', arguments: JSON.stringify({ url: additional, focus: 'SQL 教程' }),
    } }],
  } }] }
  const siteLookup: FlashResponse = { choices: [{ finish_reason: 'tool_calls', message: {
    role: 'assistant', content: null, tool_calls: [{ id: 'linked-site-search', type: 'function', function: {
      name: 'search_web', arguments: JSON.stringify({ query: 'SQL site:guides.example.org', gap: '查找给定网站的指南' }),
    } }],
  } }] }
  const searchOnly: FlashResponse = { choices: [{ ...alreadySearched.choices[0],
    message: { ...alreadySearched.choices[0].message, tool_calls: alreadySearched.choices[0].message.tool_calls!.slice(0, 1) } }] }
  const cases = [
    { name: 'no search', rounds: [readProvided], queries: [topic] },
    { name: 'search confined to the same site', rounds: [readProvided, siteLookup], queries: ['SQL site:guides.example.org', topic] },
    { name: 'model searched and left the result unread', rounds: [readProvided, searchOnly], queries: ['public SQL guides'] },
    { name: 'model already searched', rounds: [readProvided, alreadySearched], queries: ['public SQL guides'] },
  ]
  for (const fixture of cases) await context.test(fixture.name, async () => {
    const store = new WorkspaceStore(':memory:')
    const record = store.createResearch(`读取 ${provided}，${topic}`)
    const calls: string[] = []
    const queries: string[] = []
    const rounds = [...fixture.rounds, modelRounds[3]]
    try {
      await new ResearchRun(record, 'fixture', new AbortController().signal, {
        search: async (query) => {
          queries.push(query)
          return [{ ...firstSource, url: provided }, { ...secondSource, url: additional }]
        },
        read: async (url) => {
          calls.push(url)
          return { title: `SQL reference at ${url}`, content: `# SQL reference\n\nPublic SQL teaching materials are available at ${url}.` }
        },
      }, {
        plan: async () => rounds.shift()!,
        write: async (messages) => {
          const { evidence } = JSON.parse(messages[1].content ?? '{}') as { evidence: { url: string; id: string }[] }
          const citation = evidence.find(({ url }) => url === additional)
          assert.ok(citation)
          return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
            findings: [{ text: '另一份公开 SQL 教程可供对照。', citations: [{ id: citation.id }] }], unresolved: [],
          }) } }] }
        },
      }, {
        checkpoint: (state) => store.saveResearch(state),
        snapshot: (url, title, content) => store.saveSnapshot(url, title, content, record.id),
      }).run()
      assert.deepEqual(queries, fixture.queries)
      assert.deepEqual(calls, [provided, additional])
      assert.equal(record.status, 'completed')
      const ref = record.sources.find(({ url }) => url === additional)?.passages
        .find(({ id }) => id === record.answer?.findings[0].citations[0].id)
      assert.equal(store.researchSnapshot(record.id, ref?.snapshotId ?? '')?.url, additional)
    } finally { store.close() }
  })
})

test('link recovery leaves explicit source restrictions and provider restrictions in effect', async () => {
  const store = new WorkspaceStore(':memory:')
  let reads = 0
  const topic = '只使用这个链接，列出原文提到的类似网站。 https://docs.example.net/guide'
  try {
    for (const finish of ['stop', 'content_filter']) {
      const record = store.createResearch(topic)
      await new ResearchRun(record, 'fixture', new AbortController().signal, {
        search: async () => { assert.fail('Unexpected search beyond the linked source') },
        read: async () => { reads += 1; throw new AppError({ code: 'restricted', status: 403, message: 'Fixture blocked' }) },
      }, {
        plan: async () => ({ choices: [{ ...modelRounds[3].choices[0], finish_reason: finish }] }),
        write: async () => { assert.fail('No available evidence') },
      }, {
        checkpoint: (state) => store.saveResearch(state),
        snapshot: () => { assert.fail('No available page') },
      }).run()
      if (finish === 'stop') {
        assert.match(record.answer?.unresolved[0] ?? '', /已尝试读取网页/)
        assert.equal(record.usage.fetchAttempts, 1)
      } else {
        assert.equal(record.issue?.code, 'restricted')
        assert.equal(record.usage.fetchAttempts, 0)
      }
    }
    assert.equal(reads, 1)
  } finally { store.close() }
})

test('an exhausted source stays failed while research reads a different source and answers', async () => {
  const store = new WorkspaceStore(':memory:')
  const record = store.createResearch(question)
  const rounds: FlashResponse[] = [modelRounds[0], modelRounds[0], modelRounds[2], modelRounds[3]]
  const fetched: string[] = []
  const alternate = {
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
      findings: [{ text: secondText, citations: [{ id: 'E1' }] }], unresolved: [],
    }) } }],
  } satisfies FlashResponse
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async (_query, _key, _signal, _count, options) => options?.needContent ? [] : [firstSource, secondSource],
      read: async (url) => {
        fetched.push(url)
        if (url === firstSource.url) throw new AppError({ code: 'timeout', status: 504, message: 'fixture 504' }, 0)
        return fixturePages[secondSource.url]
      },
    }, {
      plan: async () => rounds.shift()!,
      write: async () => alternate,
    }, {
      checkpoint: (state) => store.saveResearch(state),
      snapshot: (url, title, text) => store.saveSnapshot(url, title, text, record.id),
    }).run()

    assert.deepEqual(fetched, [firstSource.url, firstSource.url, secondSource.url])
    assert.equal(record.usage.fetchAttempts, 3)
    assert.equal(record.usage.fetchSuccesses, 1)
    assert.equal(record.steps.filter((step) => step.kind === 'read' && step.issue?.status === 504).length, 1)
    assert.equal(record.steps.filter((step) => step.kind === 'read').find((step) => step.url === firstSource.url)?.fetchAttempts, 2)
    assert.equal(record.status, 'completed')
    assert.equal(record.answer?.findings[0].text, secondText)
  } finally { store.close() }
})

test('research gives a slow Fetch more time and retries a temporary failure once', async () => {
  const store = new WorkspaceStore(':memory:')
  const record = store.createResearch(question)
  const waits: (number | undefined)[] = []
  let plans = 0
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async (_query, _key, _signal, _count, options) => {
        assert.equal(options?.needContent, false)
        return [firstSource]
      },
      read: async (url, _key, _signal, timeout) => {
        waits.push(timeout)
        if (waits.length === 1) throw new AppError({ code: 'timeout', status: 504, message: 'fixture 504' }, 0)
        return fixturePages[url as keyof typeof fixturePages]
      },
    }, {
      plan: async () => plans++ ? modelRounds[3] : modelRounds[0],
      write: async () => ({
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
          findings: [{ text: firstText, citations: [{ id: 'E1' }] }], unresolved: [],
        }) } }],
      }),
    }, {
      checkpoint: (state) => store.saveResearch(state),
      snapshot: (url, title, text) => store.saveSnapshot(url, title, text, record.id),
    }).run()
    assert.deepEqual(waits, [30_000, 30_000])
    assert.equal(record.usage.fetchAttempts, 2)
    assert.equal(record.usage.fetchSuccesses, 1)
    assert.equal(record.status, 'completed')
    assert.equal(record.answer?.findings[0].text, firstText)
  } finally { store.close() }
})

test('a persistently slow Fetch uses the matching indexed body while preserving its timeout in the timeline', async () => {
  const store = new WorkspaceStore(':memory:')
  const record = store.createResearch(question)
  const matching = { ...firstSource, content: `# SQLite FTS5\n\n${firstText}` }
  const different = { ...matching, url: `${matching.url}?edition=other`, content: 'Wrong edition.' }
  let plans = 0
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async (query, _key, _signal, _count, options) => {
        if (!options?.needContent) return [firstSource]
        assert.equal(query, 'site:www.sqlite.org/fts5.html')
        return [different, matching]
      },
      read: async () => { throw new AppError({ code: 'timeout', message: 'Fixture deadline' }, 0) },
    }, {
      plan: async () => plans++ ? modelRounds[3] : modelRounds[0],
      write: async (messages) => {
        assert.doesNotMatch(messages[1].content!, /Wrong edition/)
        return {
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
            findings: [{ text: firstText, citations: [{ id: 'E1' }] }], unresolved: [],
          }) } }],
        }
      },
    }, {
      checkpoint: (state) => store.saveResearch(state),
      snapshot: (url, title, text) => store.saveSnapshot(url, title, text, record.id),
    }).run()
    const read = record.steps.find((step) => step.kind === 'read')!
    assert.equal(read.method, 'search-content')
    assert.equal(read.fetchIssue?.code, 'timeout')
    assert.equal(read.issue, undefined)
    assert.equal(record.usage.fetchAttempts, 2)
    assert.equal(record.usage.fetchSuccesses, 0)
    assert.equal(record.usage.searchAttempts, 2)
    assert.equal(record.status, 'completed')
    const citation = record.answer?.findings[0].citations[0].id
    const passage = record.sources[0].passages.find(({ id }) => id === citation)!
    assert.equal(store.researchSnapshot(record.id, passage.snapshotId)?.url, matching.url)
  } finally { store.close() }
})

test('a late Fetch uses the remaining retrieval time and leaves the reserved time for writing', async (context) => {
  const store = new WorkspaceStore(':memory:')
  const record = store.createResearch(question)
  let now = Date.now()
  context.mock.method(Date, 'now', () => now)
  let plans = 0
  const waits: (number | undefined)[] = []
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async () => [firstSource, secondSource],
      read: async (url, _key, _signal, timeout) => {
        waits.push(timeout)
        if (url === secondSource.url) {
          now += timeout!
          throw new AppError({ code: 'timeout', message: 'Fixture deadline' }, 0)
        }
        return fixturePages[firstSource.url]
      },
    }, {
      plan: async () => {
        if (plans++ === 0) return modelRounds[0]
        now += 189_000
        return modelRounds[2]
      },
      write: async () => ({
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
          findings: [{ text: firstText, citations: [{ id: 'E1' }] }], unresolved: [],
        }) } }],
      }),
    }, {
      checkpoint: (state) => store.saveResearch(state),
      snapshot: (url, title, text) => store.saveSnapshot(url, title, text, record.id),
    }).run()
    assert.deepEqual(waits, [30_000, 3000])
    assert.equal(record.usage.searchAttempts, 1)
    assert.equal(record.usage.fetchAttempts, 2)
    assert.equal(record.status, 'completed')
  } finally { store.close() }
})

test('a later planner timeout leaves a recorded step and writes with saved evidence', async () => {
  const store = new WorkspaceStore(':memory:')
  const record = store.createResearch(question)
  let plans = 0
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async () => [firstSource],
      read: async () => fixturePages[firstSource.url],
    }, {
      plan: async (_messages, _tools, _key, _signal, remaining) => {
        assert.ok(remaining && remaining <= 192_000)
        if (plans++ === 0) return modelRounds[0]
        throw new AppError({ code: 'timeout', message: 'Fixture planner timeout' })
      },
      write: async (messages) => {
        assert.ok(messages[1].content?.includes(firstText))
        return {
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
            findings: [{ text: firstText, citations: [{ id: 'E1' }] }], unresolved: [],
          }) } }],
        }
      },
    }, {
      checkpoint: (state) => store.saveResearch(state),
      snapshot: (url, title, text) => store.saveSnapshot(url, title, text, record.id),
    }).run()
    const saved = store.research(record.id)!
    assert.equal(saved.status, 'completed')
    assert.equal(saved.issue, undefined)
    const later = saved.steps.filter((step) => step.kind === 'plan')[1]
    assert.equal(later.issue?.code, 'timeout')
    assert.equal(saved.steps.at(-1)?.kind, 'write')
    assert.equal(saved.answer?.findings[0].citations[0].id, 'E1')
  } finally { store.close() }
})

test('named document lookup preserves the original URL even when a mirror was read first', async () => {
  const store = new WorkspaceStore(':memory:')
  const question = '请用 Example 官方手册第 14 版核对租期。'
  const record = store.createResearch(question)
  const mirror = { ...firstSource, url: 'https://mirror.example.net/guide.html' }
  const preview = { ...firstSource, url: 'https://preview.example.org/docs/14/guide.html' }
  const official = { ...firstSource, url: 'https://www.example.org/docs/14/guide.html', title: 'Lease Guide' }
  const wrongEdition = { ...official, url: 'https://www.example.org/docs/15/guide.html' }
  const outside = { ...firstSource, url: 'https://example.org.invalid/guide.html' }
  const content = '# Lease Guide\n\nA lease lasts 30 days.'
  const sources = [wrongEdition, preview, official, outside].map((source) => ({ ...source, content }))
  const call = (id: string, name: string, args: object): FlashResponse => ({ choices: [{ finish_reason: 'tool_calls', message: {
    role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  } }] })
  const rounds = [call('mirror', 'read_web', { sourceId: 'S1', focus: 'lease days' }),
    call('find', 'find_document', { title: 'Lease Guide', site: 'example.org/docs/14', keywords: 'lease', gap: '查到官方租期手册' }), modelRounds[3]]
  const readUrls: string[] = []
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async (query, _key, _signal, count, options) => {
        if (query === question) return [mirror]
        assert.equal(query, '"Lease Guide" lease site:example.org/docs/14')
        assert.equal(count, 16)
        assert.deepEqual(options, { originalQuestion: question, needContent: true })
        return sources
      },
      read: async (url) => {
        readUrls.push(url)
        return { title: 'Lease Guide', content }
      },
    }, {
      plan: async (messages) => {
        const lookup = messages.find((message) => message.role === 'tool' && message.tool_call_id === 'find')
        if (lookup) {
          const returned = JSON.parse(lookup.content ?? '{}')
          assert.deepEqual(returned.candidates.map((candidate: { url: string }) => candidate.url), [official.url, preview.url])
          assert.equal(returned.evidence.url, official.url)
        }
        return rounds.shift()!
      },
      write: async (messages) => {
        const input = JSON.parse(messages.at(-1)!.content!)
        assert.ok(input.evidence.length > 0)
        assert.ok(input.evidence.every((item: { url: string }) => item.url === official.url))
        const original = input.evidence.find((item: { text: string }) => item.text.includes('30 days'))
        return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
          findings: [{ text: '租期为 30 天。', citations: [{ id: original.id }] }], unresolved: [],
        }) } }] }
      },
    }, {
      checkpoint: (state) => store.saveResearch(state),
      snapshot: (url, title, text) => store.saveSnapshot(url, title, text, record.id),
    }).run()

    assert.deepEqual(readUrls, [mirror.url])
    assert.equal(record.status, 'completed')
    assert.deepEqual(record.sources.map((source) => source.url), [mirror.url, official.url])
    assert.equal(record.steps.find((step) => step.kind === 'read' && step.url === official.url && step.method === 'search-content')?.kind, 'read')
    const officialSource = record.sources[1]
    const anchor = officialSource.passages.find(({ id }) => id === record.answer!.findings[0].citations[0].id)!
    assert.equal(store.researchSnapshot(record.id, anchor.snapshotId)?.url, official.url)
    assert.equal(anchor.text, 'A lease lasts 30 days.')
    assert.ok(record.steps.some((step) => 'results' in step && step.results?.some(({ url, content }) => url === official.url && content === '')))
  } finally { store.close() }
})

test('re-reading indexed evidence fetches one fresh version without moving earlier anchors', async () => {
  const store = new WorkspaceStore(':memory:')
  const question = 'Example 官方排班手册规定周六几点开始？'
  const record = store.createResearch(question)
  const original = { ...firstSource, url: 'https://example.org/roster.html', title: 'Roster Guide',
    content: '# Roster Guide\n\nThe office opens on weekdays and Saturdays.' }
  const reads: string[] = []
  let planCount = 0
  const call = (id: string, name: string, args: object): FlashResponse => ({ choices: [{ finish_reason: 'tool_calls', message: {
    role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  } }] })
  const rounds = [call('locate', 'find_document', { title: 'Roster Guide', site: 'example.org', keywords: 'Saturday', gap: '周六营业时间' }),
    call('refresh', 'read_web', { sourceId: 'S1', focus: 'Saturday opens' }),
    call('cache', 'read_web', { sourceId: 'S1', focus: 'Saturday hours' }), modelRounds[3]]
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async (query) => query === question ? [] : [original],
      read: async (url) => {
        reads.push(url)
        return { title: original.title, content: '# Roster Guide\n\nOn Saturdays the office opens at 09:00.' }
      },
    }, {
      plan: async () => rounds[planCount++],
      write: async (messages) => {
        const input = JSON.parse(messages.at(-1)!.content!)
        const anchor = input.evidence.find((item: { text: string }) => item.text.includes('09:00'))
        return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
          findings: [{ text: '周六 09:00 开始。', citations: [{ id: anchor.id }] }], unresolved: [],
        }) } }] }
      },
    }, {
      checkpoint: (state) => store.saveResearch(state),
      snapshot: (url, title, text) => store.saveSnapshot(url, title, text, record.id),
    }).run()

    assert.equal(record.status, 'completed')
    assert.deepEqual(reads, [original.url])
    assert.equal(record.sources.length, 1)
    const passages = record.sources[0].passages.filter(({ startLine }) => startLine === 3)
    assert.equal(passages.length, 2)
    assert.notEqual(passages[0].snapshotId, passages[1].snapshotId)
    assert.equal(store.researchSnapshot(record.id, passages[0].snapshotId)?.markdown, original.content)
    assert.equal(record.answer?.findings[0].citations[0].id, passages[1].id)
  } finally { store.close() }
})

test('one malformed model response is rewritten using the same saved evidence', async () => {
  const store = new WorkspaceStore(':memory:')
  const record = store.createResearch(question)
  let plans = 0
  let writes = 0
  try {
    await new ResearchRun(record, 'fixture', new AbortController().signal, {
      search: async () => [firstSource],
      read: async () => fixturePages[firstSource.url],
    }, {
      plan: async () => plans++ ? modelRounds[3] : modelRounds[0],
      write: async (messages) => {
        writes += 1
        const content = writes === 1 ? '{"findings":"invalid"}' : JSON.stringify({
          findings: [{ text: 'SQLite trigram needs three characters.', citations: [{ id: 'E1' }] }], unresolved: [],
        })
        if (writes === 2) assert.match(messages.at(-1)!.content!, /JSON 结构无效/)
        return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] }
      },
    }, {
      checkpoint: (state) => store.saveResearch(state),
      snapshot: (url, title, text) => store.saveSnapshot(url, title, text, record.id),
    }).run()

    assert.equal(writes, 2)
    assert.equal(record.usage.flashAttempts, 4)
    assert.equal(record.usage.fetchAttempts, 1)
    assert.equal(record.status, 'completed')
    assert.equal(record.answer?.findings[0].citations[0].id, 'E1')
  } finally { store.close() }
})
