import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import type { SearchResult } from '../../src/shared/contracts'
import type { DocumentAnswer } from '../../src/shared/documents'
import type { ResearchRecord } from '../../src/shared/research'
import { names, writeDocumentFixtures } from '../fixtures/documents'
import { data, documentEvidence, researchEvidence, researchTimeout, seedCredential, waitForWorkspace } from './live-support'
import { answerCases, fetchCases, localCases, ocrCases, researchCases, searchCases, sources } from './stage4-cases'

type RequestSample = { endpoint: string; status?: number; ms: number; query?: string; url?: string }
type Monitor = typeof globalThis & { stage4Requests: RequestSample[] }
type CaseResult = { id: string; ms: number; requests: RequestSample[]; [key: string]: unknown }
function sourceKey(value: string) {
  const url = URL.parse(value)
  return url ? url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/$/, '') : value
}

function sourceRanks(list: string[], expected: (keyof typeof sources)[]) {
  return Object.fromEntries(expected.map((source) => {
    const index = list.findIndex((candidate) => sources[source].test(sourceKey(candidate)))
    return [source, index < 0 ? null : index + 1]
  }))
}

function searchRows(results: SearchResult[]) {
  return results.map(({ url, title }) => ({ url, title }))
}

async function openApp(executablePath: string, profile: string, offline = false) {
  const app = await _electron.launch({ executablePath, args: [`--user-data-dir=${profile}`] })
  let window: Page
  try {
    window = await app.firstWindow({ timeout: 30_000 })
    await waitForWorkspace(window)
  }
  catch (error) { app.process().kill(); throw error }
  await app.evaluate(({ BrowserWindow, net }, block) => {
    BrowserWindow.getAllWindows()[0].hide()
    const monitor = globalThis as Monitor
    monitor.stage4Requests = []
    const fetchFromDeepSeek = net.fetch.bind(net)
    net.fetch = async (target, init) => {
      const url = new URL(String(target))
      if (url.hostname !== 'api.deepseek.com') return fetchFromDeepSeek(target, init)
      const start = performance.now()
      const sample: RequestSample = { endpoint: url.pathname, ms: 0 }
      if (url.pathname === '/v1/tools/search') sample.query = JSON.parse(String(init?.body)).query
      if (url.pathname === '/v1/tools/fetch') sample.url = JSON.parse(String(init?.body)).url
      try {
        if (block) throw new Error('Offline restart check')
        const response = await fetchFromDeepSeek(target, init)
        sample.status = response.status
        return response
      } finally {
        sample.ms = Math.round(performance.now() - start)
        monitor.stage4Requests.push(sample)
      }
    }
  }, offline)
  return { app, window }
}

async function seedPublicWebHistory(profile: string, checkpoint: string) {
  const rows = JSON.parse(await readFile(join(checkpoint, 'public-web-checkpoint.json'), 'utf8')) as
    Record<string, Record<string, string | number | null>[]>
  const db = new DatabaseSync(join(profile, 'workspace.sqlite'))
  try {
    db.exec('BEGIN IMMEDIATE')
    const tables = {
      searches: ['id', 'query', 'created_at', 'result_count', 'results_json'],
      researches: ['id', 'query', 'created_at', 'status', 'record_json'],
      snapshots: ['id', 'url', 'title', 'markdown', 'created_at', 'research_id'],
    }
    for (const [name, columns] of Object.entries(tables)) {
      const insert = db.prepare(`INSERT INTO ${name} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`)
      for (const row of rows[name]) insert.run(...columns.map((column) => row[column]))
    }
    db.exec('COMMIT')
  } finally { db.close() }
}

async function run(executablePath: string, expectedVersion: string, output: string, checkpoint?: string) {
  await mkdir(output, { recursive: true })
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent eval '))
  const cases: CaseResult[] = []
  const startedAt = new Date().toISOString()
  let webObservedAt: string | undefined
  let app: ElectronApplication | undefined
  try {
    let opened = await openApp(executablePath, profile)
    app = opened.app
    let window = opened.window
    const version = await app.evaluate(({ app }) => ({ version: app.getVersion(), packaged: app.isPackaged }))
    if (!version.packaged || version.version !== expectedVersion) throw new Error('Packaged version differs from the requested evaluation version.')
    await app.close()
    app = undefined
    await seedCredential(profile)
    if (checkpoint) {
      const prior = JSON.parse(await readFile(join(checkpoint, 'observations.json'), 'utf8')) as
        { version: string; startedAt: string; cases: CaseResult[] }
      const expected = [...searchCases, ...fetchCases, ...researchCases].map(({ id }) => id)
      const webCases = prior.cases.slice(0, expected.length)
      if (prior.version !== expectedVersion || webCases.length !== expected.length || webCases.some(({ id }, index) => id !== expected[index])) {
        throw new Error('The public web checkpoint does not match the requested packaged version and fixed cases.')
      }
      cases.push(...webCases)
      webObservedAt = prior.startedAt
      await seedPublicWebHistory(profile, checkpoint)
    }
    opened = await openApp(executablePath, profile)
    app = opened.app
    window = opened.window
    const documentIds: Partial<Record<keyof typeof names, string>> = {}
    const saved: { research?: ResearchRecord; document?: DocumentAnswer; search?: string; page?: string } = {}
    if (checkpoint) {
      const { history } = data(await window.evaluate(() => self.desktop.initialize()))
      saved.search = history.find(({ kind }) => kind === 'search')?.id
      saved.page = history.find(({ kind }) => kind === 'page')?.id
      const research = history.find(({ kind }) => kind === 'research')
      if (research) saved.research = data(await window.evaluate((id) => self.desktop.getResearch(id), research.id))
    }

    async function record(id: string, action: () => Promise<Record<string, unknown>>) {
      await app!.evaluate(() => { (globalThis as Monitor).stage4Requests.length = 0 })
      const start = performance.now()
      let result: Record<string, unknown>
      try { result = await action() }
      catch (error) { result = { pass: false, error: error instanceof Error ? error.message.split('\n')[0] : 'Unexpected evaluation error' } }
      const ms = Math.round(performance.now() - start)
      const requests = await app!.evaluate(() => (globalThis as Monitor).stage4Requests)
      const observation = { id, ms, requests, ...result }
      cases.push(observation)
      await writeFile(join(output, 'observations.json'), JSON.stringify({ startedAt, webObservedAt, ...version, cases }, null, 2), 'utf8')
      process.stdout.write(`${id} ${ms}ms ${requests.length} requests ${JSON.stringify({ pass: result.pass, status: result.status, error: result.error, ranks: result.ranks, recall: result.recall })}\n`)
    }

    for (const fixture of checkpoint ? [] : searchCases) await record(fixture.id, async () => {
      const result = data(await window.evaluate((query) => self.desktop.search(query), fixture.query))
      saved.search = result.record.id
      const ranks = sourceRanks(result.record.results.map(({ url }) => url), fixture.expected)
      const wire = await app!.evaluate(() => (globalThis as Monitor).stage4Requests[0]?.query)
      return { query: fixture.query, verbatim: wire === fixture.query && result.record.query === fixture.query,
        pass: Object.values(ranks).every((rank) => rank !== null) && wire === fixture.query, ranks, results: searchRows(result.record.results) }
    })

    for (const fixture of checkpoint ? [] : fetchCases) await record(fixture.id, async () => {
      const result = await window.evaluate((url) => self.desktop.read(url, true), fixture.url)
      if (!result.ok) return { url: fixture.url, pass: !fixture.contains && ['unavailable', 'restricted'].includes(result.issue.code), issue: result.issue }
      saved.page = result.data.record.id
      return { url: fixture.url, pass: !!fixture.contains && result.data.record.markdown.includes(fixture.contains),
        length: result.data.record.markdown.length, title: result.data.record.title }
    })

    for (const fixture of checkpoint ? [] : researchCases) await record(fixture.id, async () => {
      const start = performance.now()
      const { record: draft } = data(await window.evaluate((q) => self.desktop.startResearch(q), fixture.query))
      let task = draft
      const expiration = performance.now() + researchTimeout
      while (task.status === 'running' && performance.now() < expiration) {
        await delay(750)
        task = data(await window.evaluate((id) => self.desktop.getResearch(id), task.id))
      }
      const terminalMs = Math.round(performance.now() - start)
      if (task.answer?.findings.length) saved.research = task
      const evidence = await researchEvidence(window, task)
      const steps = task.steps.flatMap((step) => {
        if (step.kind === 'search' || step.kind === 'supplement') return [{ ...step, results: searchRows(step.results ?? []) }]
        return []
      })
      const first = steps[0]?.results ?? []
      const all = steps.flatMap(({ results }) => results.map(({ url }) => url))
      const ranks = sourceRanks(first.map(({ url }) => url), fixture.expected)
      const recall = { pooled: sourceRanks(all, fixture.expected), evidence: sourceRanks(task.sources.map(({ url }) => url), fixture.expected),
        cited: sourceRanks(evidence.flatMap(({ url }) => url ? [url] : []), fixture.expected) }
      return { query: fixture.query, status: task.status, issue: task.issue, terminalMs, ranks, recall, usage: task.usage,
        answer: task.answer, evidence, steps, reads: task.steps.filter(({ kind }) => kind === 'read'), truth: fixture.truth,
        uniqueSearchUrls: new Set(all.map(sourceKey)).size, uniqueHosts: new Set(all.map((url) => URL.parse(url)?.hostname)).size }
    })

    const paths = writeDocumentFixtures(join(profile, 'fixtures'))
    await app.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
    }, Object.values(paths))
    const imported = data(await window.evaluate(() => self.desktop.documents.import()))
    for (const [file, name] of Object.entries(names)) {
      documentIds[file as keyof typeof names] = imported.imported.find((item) => item.name === name)?.id
    }

    for (const fixture of localCases) await record(fixture.id, async () => {
      const id = documentIds[fixture.file]
      if (!id) throw new Error(`Missing fixture ${fixture.file}`)
      const hits = data(await window.evaluate(({ term, id }) => self.desktop.documents.search(term, id), { term: fixture.term, id }))
      return { pass: hits.some(({ page, text }) => page === fixture.page && text.includes(fixture.contains)), hits }
    })

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive())
    await window.getByRole('button', { name: '文档库', exact: true }).click()
    for (const fixture of ocrCases) await record(fixture.id, async () => {
      const id = documentIds[fixture.file]
      if (!id) throw new Error(`Missing fixture ${fixture.file}`)
      const before = data(await window.evaluate(({ id, page }) => self.desktop.documents.page(id, page), { id, page: fixture.page }))
      await window.getByRole('button', { name: `打开文档 ${names[fixture.file]}` }).click()
      if (fixture.page > 1) await window.getByRole('button', { name: '下一页' }).click()
      await window.getByRole('button', { name: 'OCR 识别本页', exact: true }).click({ timeout: 10_000 })
      await window.getByRole('button', { name: '确认发送本页' }).click()
      const expiration = performance.now() + 130_000
      let after = before
      while ((!after.lastOcr || after.lastOcr.status === 'running') && performance.now() < expiration) {
        await delay(500)
        after = data(await window.evaluate(({ id, page }) => self.desktop.documents.page(id, page), { id, page: fixture.page }))
      }
      return { pass: !before.text.trim() && after.source === 'ocr' && after.text.includes(fixture.contains),
        file: after.document.name, page: after.page, text: after.text, ocr: after.lastOcr }
    })

    for (const fixture of answerCases) await record(fixture.id, async () => {
      const id = fixture.file ? documentIds[fixture.file] : undefined
      if (fixture.file && !id) throw new Error(`Missing fixture ${fixture.file}`)
      const answer = data(await window.evaluate(({ question, id }) => self.desktop.documents.ask(question, id), { question: fixture.question, id }))
      if (answer.findings.length) saved.document = answer
      const evidence = await documentEvidence(window, answer)
      const verified = fixture.expected.map(({ code, file, page }) => ({ code, file: names[file], page,
        supported: answer.findings.some(({ text, citations }) => text.includes(code) && citations.some(({ id }) =>
          evidence.some((anchor) => anchor.id === id && anchor.valid && anchor.file === names[file] && anchor.page === page && anchor.text?.includes(code)))) }))
      return { pass: verified.every(({ supported }) => supported), answer: { findings: answer.findings, unresolved: answer.unresolved },
        evidence, verified, usage: answer.usage }
    })

    await app.close()
    app = undefined
    opened = await openApp(executablePath, profile, true)
    app = opened.app
    window = opened.window
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive())
    await record('H01', async () => {
      const { history, keyConfigured } = data(await window.evaluate(() => self.desktop.initialize()))
      const found = [saved.search, saved.page, saved.research?.id, saved.document?.id].map((id) => history.some((entry) => entry.id === id))
      const research = saved.research ? await researchEvidence(window, saved.research) : []
      const documents = saved.document ? await documentEvidence(window, saved.document) : []
      const hits = data(await window.evaluate(() => self.desktop.documents.search('RIVER-7428')))
      if (saved.document) {
        await window.getByRole('button', { name: `查看文档问答 ${saved.document.query}` }).click()
        const selected = window.getByRole('button', { name: /打开文档引用.*混合巡检报告/ }).last()
        await selected.click()
        await expect(window.locator('.doc-line.marked').first()).toBeVisible()
        await window.screenshot({ path: join(output, 'offline-citation.png') })
      }
      return { pass: keyConfigured && found.every(Boolean) && !!research.length && research.every(({ valid }) => valid) &&
        !!documents.length && documents.every(({ valid }) => valid) && hits.some(({ page }) => page === 2), found, keyConfigured,
      researchAnchors: research.length, documentAnchors: documents.length, localOcrHit: !!hits.length }
    })
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
}

const [exe, version, output, checkpoint] = process.argv.slice(2)
if (process.env.RESEARCH_AGENT_LIVE !== '1' || !exe || !version || !output) {
  throw new Error('Opt in with RESEARCH_AGENT_LIVE=1 and pass the packaged executable path, version, and output directory.')
}
await run(resolve(exe), version, resolve(output), checkpoint && resolve(checkpoint))
