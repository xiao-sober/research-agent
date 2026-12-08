import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Result, Snapshot } from '../../src/shared/contracts'
import type { DocumentAnswer } from '../../src/shared/documents'
import type { ResearchRecord } from '../../src/shared/research'
import { imageCode, scanCode } from '../fixtures/documents'
import { extendedDocuments, names } from '../fixtures/extended-documents'
import { researchCases, searches, sourceUrls, webReads, type Source } from './extended-cases'
import { data, documentEvidence, researchEvidence, researchTimeout, seedCredential, waitForWorkspace } from './live-support'
import { taskLabels, type TaskKind } from '../../src/renderer/task-routing'

type Mode = 'live' | 'offline' | 'empty' | '401' | '404' | '429' | '504' | 'hold' | 'ocr-partial' | 'ocr-cut'
type Request = { endpoint: string; mode: Mode; query?: string; url?: string; status?: number; ms?: number;
  upstreamUrls?: string[]; upload?: { name: string; mime: string; size: number } }
type State = typeof globalThis & { extendedEval: { mode: Mode; requests: Request[] } }
type Row = { id: string; name: string; ms: number; requests: Request[] } & Record<string, unknown>

function issue<T>(result: Result<T>) { return result.ok ? undefined : result.issue.code }

function sourceKey(value: string) {
  const url = new URL(value)
  return url.hostname.toLowerCase().replace(/^www\./, '') + url.pathname.toLowerCase().replace(/\/$/, '')
}

function ranks(urls: string[], expected: Source[]) {
  return Object.fromEntries(expected.map((key) => {
    const index = urls.findIndex((url) => URL.canParse(url) && sourceKey(url) === sourceKey(sourceUrls[key]))
    return [key, index < 0 ? null : index + 1]
  }))
}

async function attach(exe: string, profile: string, mode: Mode) {
  const app = await _electron.launch({ executablePath: exe, args: ['--user-data-dir=' + profile] })
  try {
    const window = await app.firstWindow({ timeout: 25_000 })
    window.setDefaultTimeout(10_000)
    await waitForWorkspace(window)
    await app.evaluate(({ net, BrowserWindow }, initialMode) => {
      BrowserWindow.getAllWindows()[0].showInactive()
      const state: State['extendedEval'] = (globalThis as State).extendedEval = { mode: initialMode, requests: [] }
      const transport = net.fetch.bind(net)
      net.fetch = async (target, init) => {
        const url = new URL(String(target))
        if (url.hostname !== 'api.deepseek.com') return transport(target, init)
        const start = performance.now()
        const request: Request = { endpoint: url.pathname, mode: state.mode }
        state.requests.push(request)
        if (url.pathname === '/v1/tools/search') request.query = JSON.parse(String(init?.body)).query
        if (url.pathname === '/v1/tools/fetch') request.url = JSON.parse(String(init?.body)).url
        if (init?.body instanceof FormData) {
          const file = init.body.get('file')
          if (file && typeof file !== 'string') request.upload = { name: file.name, mime: file.type, size: file.size }
        }
        try {
          let response: Response
          switch (state.mode) {
            case 'offline':
            case 'ocr-cut': throw new Error('Simulated transport interruption')
            case 'hold':
              await new Promise<void>((_, reject) => {
                if (init?.signal?.aborted) reject(init.signal.reason)
                else init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
              })
              throw new Error('Held request ended')
            case '401':
            case '404':
            case '429':
            case '504':
              response = new Response(null, { status: Number(state.mode) })
              break
            case 'empty': response = Response.json({ results: [] }); break
            case 'ocr-partial':
              response = Response.json({ id: 'local-test-partial', object: 'ocr.result', purpose: 'rich_layout_recognition',
                page_count: 1, pages: [{ index: 0, text: 'Rescan revision code: RIVET-3186', finish_reason: 'length' }],
                usage: { input_tokens: 12, output_tokens: 6, total_tokens: 18 } })
              break
            case 'live': response = await transport(target, init); break
          }
          request.status = response.status
          if (response.ok && request.query !== undefined) {
            const observed = await response.clone().json() as { results: { url: string }[] }
            request.upstreamUrls = observed.results.map(({ url }) => url)
          }
          return response
        } finally {
          request.ms = Math.round(performance.now() - start)
        }
      }
    }, mode)
    return { app, window }
  } catch (error) { await app.close(); throw error }
}

async function waitForResearch(window: Page, id: string) {
  const until = performance.now() + researchTimeout
  let task = data(await window.evaluate((key) => self.desktop.getResearch(key), id))
  while (task.status === 'running' && performance.now() < until) {
    await delay(400)
    task = data(await window.evaluate((key) => self.desktop.getResearch(key), id))
  }
  return task
}

async function run(exe: string, output: string, expectedVersion: string, checkpoint?: string) {
  await mkdir(output, { recursive: true })
  const prior = checkpoint ? JSON.parse(await readFile(checkpoint, 'utf8')) as
    { version: string; startedAt: string; cases: Row[] } : undefined
  const completedIds = ['A01', 'A02', ...Array.from({ length: 12 }, (_, i) => 'S' + String(i + 1).padStart(2, '0')),
    ...Array.from({ length: 7 }, (_, i) => 'W0' + (i + 1)), ...researchCases.slice(0, 8).map(({ id }) => id)]
  const previousCases = prior?.cases.slice(0, completedIds.length) ?? []
  if (prior && (prior.version !== expectedVersion || previousCases.length !== completedIds.length ||
    previousCases.some(({ id, error }, i) => id !== completedIds[i] || error))) throw new Error('Invalid public web checkpoint.')
  const temp = await realpath(tmpdir())
  const profile = await mkdtemp(join(temp, 'Research Agent extended eval '))
  const sessionStartedAt = new Date().toISOString()
  let app: ElectronApplication | undefined
  let window!: Page
  const cases: Row[] = [...previousCases]
  const setupRequests: Request[] = []
  const skipped = new Set(previousCases.map(({ id }) => id))
  const rendererErrors: string[] = []
  const saved: { search?: { id: string; query: string }; page?: Snapshot; research?: ResearchRecord; document?: DocumentAnswer;
    cancelled?: string; interrupted?: string } = {}

  const reopen = async (mode: Mode = 'live') => {
    if (app) await app.close()
    const opened = await attach(exe, profile, mode)
    app = opened.app
    window = opened.window
    window.on('pageerror', (error) => rendererErrors.push(error.message))
  }

  try {
    await reopen()
    const version = await app!.evaluate(({ app }) => ({ version: app.getVersion(), packaged: app.isPackaged }))
    if (version.version !== expectedVersion || !version.packaged) throw new Error('Expected packaged v' + expectedVersion + '.')
    const setMode = (mode: Mode) => app!.evaluate((_, value) => { (globalThis as State).extendedEval.mode = value }, mode)
    const requests = () => app!.evaluate(() => (globalThis as State).extendedEval.requests)
    const select = (files: string[]) => app!.evaluate(({ dialog }, values) => {
      dialog.showOpenDialog = async () => ({ canceled: values.length === 0, filePaths: values })
    }, files)
    const button = (name: string | RegExp) => window.getByRole('button', { name, exact: typeof name === 'string' })
    const settingsButton = (await button('设置').count()) ? '设置' : '配置 API Key'
    const hasUnifiedInput = async () => Boolean(await window.getByRole('textbox', { name: '搜索或提问' }).count())
    const taskInput = async (kind: TaskKind, previousName: string, previousTab?: string) => {
      if (await hasUnifiedInput()) {
        const picker = window.getByLabel('任务类型')
        if (await picker.evaluate((node) => node instanceof HTMLSelectElement)) await picker.selectOption(kind)
        else {
          await picker.click()
          await window.getByRole('option', { name: taskLabels[kind], exact: true }).click()
        }
        return window.getByRole('textbox', { name: '搜索或提问' })
      }
      if (previousTab) await button(previousTab).click()
      return window.getByRole('textbox', { name: previousName })
    }
    const submitSearch = async (query: string) => {
      const field = await taskInput('search', '搜索词', '网页搜索')
      await field.fill(query)
      await field.press('Enter')
    }
    const init = async () => data(await window.evaluate(() => self.desktop.initialize()))
    const selectDoc = async (name: string) => {
      await button('文档库').click()
      await button('打开文档 ' + name).click()
    }

    async function record(id: string, name: string, action: () => Promise<Record<string, unknown>>, mode?: Mode) {
      if (skipped.has(id)) return
      await app!.evaluate(() => { (globalThis as State).extendedEval.requests.length = 0 })
      if (mode) await setMode(mode)
      const start = performance.now()
      let result: Record<string, unknown>
      try { result = await action() }
      catch (error) { result = { pass: false, error: error instanceof Error ? error.message.split('\n')[0] : String(error) } }
      const ms = Math.round(performance.now() - start)
      cases.push({ id, name, ms, requests: await requests(), ...result })
      await writeFile(join(output, 'observations.json'), JSON.stringify({ startedAt: prior?.startedAt ?? sessionStartedAt,
        resumedAt: prior ? sessionStartedAt : undefined, ...version, cases, setupRequests, rendererErrors }, null, 2), 'utf8')
      console.log(id, ms + ' ms', JSON.stringify({ pass: result.pass, status: result.status, error: result.error, ranks: result.ranks, recall: result.recall }))
      if (mode) await setMode('live')
    }

    function recordPublicPdf() {
      return record('W08', 'Fetch 返回 404 后从 RFC Editor 读取 QUIC PDF', async () => {
        const url = 'https://www.rfc-editor.org/rfc/rfc9000.pdf'
        const response = await window.evaluate((url) => self.desktop.read(url, true), url)
        if (!response.ok) return { pass: false, url, issue: response.issue }
        const result = response.data
        const cached = data(await window.evaluate((url) => self.desktop.read(url, false), url))
        return { pass: /QUIC/i.test(result.record.markdown) && /Connection ID/i.test(result.record.markdown) &&
          result.record.markdown.includes('## 第 1 页') && !result.cached && cached.cached &&
          result.record.id === cached.record.id && (await requests()).length === 1,
        url, title: result.record.title, chars: result.record.markdown.length, cached: cached.cached }
      }, '404')
    }

    if (process.env.RESEARCH_AGENT_EVAL_PDF_ONLY === '1') {
      data(await window.evaluate(() => self.desktop.saveKey('synthetic-pdf-evaluation')))
      await recordPublicPdf()
      return
    }

    await record('A01', '全新工作区、未配 Key 提示', async () => {
      const fresh = await init()
      const result = await window.evaluate(() => self.desktop.search('SQLite'))
      await expect(button(settingsButton)).toBeVisible()
      return { pass: !fresh.keyConfigured && !fresh.history.length && issue(result) === 'setup' && !(await requests()).length }
    })
    await record('A02', '凭据设置、密码框和校验', async () => {
      await button(settingsButton).click()
      const key = window.getByLabel('API Key', { exact: true })
      await expect(key).toHaveAttribute('type', 'password')
      const invalid = await window.evaluate(() => self.desktop.saveKey('two words'))
      await key.fill('synthetic-local-check')
      await button('保存 API Key').click()
      await expect(window.getByRole('dialog')).toBeHidden()
      return { pass: issue(invalid) === 'input' && (await init()).keyConfigured && !(await requests()).length }
    })
    await app!.close()
    app = undefined
    await seedCredential(profile)
    await reopen()

    for (const fixture of searches) await record(fixture.id, fixture.query, async () => {
      const result = data(await window.evaluate((query) => self.desktop.search(query), fixture.query))
      const request = (await requests())[0]
      const urls = result.record.results.map(({ url }) => url)
      const verbatim = result.record.query === fixture.query && request?.query === fixture.query
      const order = JSON.stringify(urls) === JSON.stringify(request?.upstreamUrls)
      const hits = ranks(urls, [fixture.expected])
      if (urls.length && !saved.search) saved.search = { id: result.record.id, query: result.record.query }
      return { pass: verbatim && order && (hits[fixture.expected] ?? Infinity) <= 10, verbatim, order, ranks: hits, urls }
    })
    await record('S06', '128/129 个 Unicode 码点和空白校验', async () => {
      const tests = await window.evaluate(async () => {
        const query = 'A'.repeat(127) + '🌊'
        return [await self.desktop.search(query), await self.desktop.search(query + '潮'), await self.desktop.search('　 够'.slice(0, 2))]
      })
      return { pass: tests[0].ok && issue(tests[1]) === 'input' && issue(tests[2]) === 'input' && (await requests()).length === 1 }
    }, 'empty')
    await record('S07', '空结果的界面状态', async () => {
      await submitSearch('ZQX-NO-MATCH-682137')
      await expect(window.locator('.results')).toContainText('没有返回匹配结果', { timeout: 8_000 })
      const retrieved = (await init()).history.find((entry) => entry.kind === 'search' && entry.query === 'ZQX-NO-MATCH-682137')
      return { pass: retrieved?.kind === 'search' && retrieved.count === 0 }
    }, 'empty')
    for (const [id, mode, code] of [['S08', '401', 'authentication'], ['S09', '429', 'rate-limit'], ['S10', '504', 'timeout'],
      ['S11', 'offline', 'network']] as const) {
      await record(id, '直搜故障 ' + mode, async () => {
        const response = await window.evaluate(() => self.desktop.search('public evaluation'))
        const attempts = (await requests()).length
        return { pass: issue(response) === code && (mode === '401' ? attempts === 1 : attempts >= 1 && attempts <= 2),
          issue: issue(response), attempts }
      }, mode)
    }
    await record('S12', '用户停止搜索与禁止同类重复请求', async () => {
      await submitSearch('用于取消的合成测试')
      await expect.poll(async () => (await requests()).length).toBe(1)
      const duplicate = await window.evaluate(() => self.desktop.search('duplicate'))
      await button('停止搜索').click()
      await expect(window.getByRole('textbox', { name: /^(搜索或提问|搜索词)$/ })).toBeEnabled()
      return { pass: issue(duplicate) === 'busy' && (await requests()).length === 1 &&
        !(await init()).history.some((entry) => entry.kind === 'search' && entry.query === '用于取消的合成测试') }
    }, 'hold')

    for (const fixture of webReads) await record(fixture.id, fixture.url, async () => {
      const result = await window.evaluate((url) => self.desktop.read(url, true), fixture.url)
      if (!result.ok) return { pass: false, issue: result.issue }
      const page = result.data.record
      const found = fixture.anchors.map((anchor) => anchor.test(page.markdown))
      if (!saved.page) saved.page = page
      return { pass: found.every(Boolean), title: page.title, found, chars: page.markdown.length,
        expected: fixture.anchors.map(String), url: page.url }
    })
    await record('W05', '失效网址、非法协议与真实服务错误', async () => {
      const bad = await window.evaluate(() => self.desktop.read('file:///local-test.txt', true))
      const publicMissing = await window.evaluate(() => self.desktop.read('https://example.com/research-agent-extended-no-such-page-304912', true))
      return { pass: issue(bad) === 'input' && ['unavailable', 'restricted'].includes(issue(publicMissing) ?? '') && (await requests()).length === 1,
        invalid: issue(bad), missing: publicMissing.ok ? undefined : publicMissing.issue }
    })
    await record('W06', '同 URL 缓存命中与强制刷新', async () => {
      const initial = saved.page
      if (!initial) throw new Error('No successful public webpage')
      const cached = data(await window.evaluate((url) => self.desktop.read(url, false), initial.url))
      const refreshed = data(await window.evaluate((url) => self.desktop.read(url, true), initial.url))
      return { pass: cached.cached && cached.record.id === initial.id && !refreshed.cached &&
        refreshed.record.id !== initial.id && (await requests()).length === 1 }
    })
    await record('W07', '通过原网页按钮交给系统浏览器', async () => {
      const page = saved.page
      if (!page) throw new Error('No successful public webpage')
      await app!.evaluate(({ shell }) => {
        const state = globalThis as typeof globalThis & { openedByEval?: string }
        const original = shell.openExternal
        shell.openExternal = async (url) => { state.openedByEval = url; shell.openExternal = original }
      })
      const field = await taskInput('read', '网页链接', '读取链接')
      await field.fill(page.url)
      await field.press('Enter')
      await button('原网页').click({ timeout: 8_000 })
      await expect.poll(() => app!.evaluate(() => (globalThis as typeof globalThis & { openedByEval?: string }).openedByEval)).toBe(page.url)
      await window.keyboard.press('Escape')
      await expect(button('关闭正文')).toBeHidden()
      return { pass: (await requests()).length === 0, url: page.url }
    })

    if (prior) {
      const search = data(await window.evaluate((query) => self.desktop.search(query), searches[0].query)).record
      const page = data(await window.evaluate((url) => self.desktop.read(url, true), webReads[2].url)).record
      saved.search = search
      saved.page = page
      setupRequests.push(...await requests())
    }

    for (const fixture of researchCases) {
      if (fixture.id === 'R09' && !prior) await reopen()
      await record(fixture.id, fixture.query, async () => {
        const draft = data(await window.evaluate((query) => self.desktop.startResearch(query), fixture.query)).record
        const task = await waitForResearch(window, draft.id)
        const evidence = await researchEvidence(window, task)
        if (evidence.length && (!saved.research || task.status === 'completed')) saved.research = task
        const searches = task.steps.flatMap((step) => step.kind === 'search' || step.kind === 'supplement'
          ? [{ kind: step.kind, query: step.query, goal: step.goal, issue: step.issue, urls: step.results?.map(({ url }) => url) ?? [] }] : [])
        const recall = {
          searched: ranks(searches.flatMap(({ urls }) => urls), fixture.expected),
          read: ranks(task.sources.map(({ url }) => url), fixture.expected),
          cited: ranks(evidence.flatMap(({ url }) => url ? [url] : []), fixture.expected),
        }
        return { status: task.status, issue: task.issue, usage: task.usage, answer: task.answer, evidence, recall, searches,
          reads: task.steps.filter(({ kind }) => kind === 'read'), facts: fixture.facts,
          transportOk: task.status === 'completed' || task.status === 'partial' }
      })
    }
    await record('R10', '用户停止研究，并保存取消状态', async () => {
      const field = await taskInput('research', '研究问题', '智能研究')
      await field.fill('本机取消测试，查询 Unicode 规范化术语')
      await button('开始研究').click()
      await expect.poll(async () => (await requests()).length).toBe(1)
      await button('停止研究').click()
      const entry = (await init()).history.find((row) => row.kind === 'research' && row.query.startsWith('本机取消测试'))
      if (!entry) throw new Error('No started research in history')
      saved.cancelled = entry.id
      const task = await waitForResearch(window, entry.id)
      return { pass: task.status === 'cancelled' && (await requests()).length === 1, status: task.status }
    }, 'hold')

    const fixtures = extendedDocuments(join(profile, 'synthetic-fixtures'))
    const ids: Partial<Record<keyof typeof names, string>> = {}
    function file(key: keyof typeof names) {
      const value = ids[key]
      if (!value) throw new Error('Document fixture missing: ' + key)
      return value
    }
    const readDocumentPage = async (key: keyof typeof names, page: number) =>
      data(await window.evaluate(({ id, page }) => self.desktop.documents.page(id, page), { id: file(key), page }))
    const docSearch = async (term: string, key?: keyof typeof names) =>
      data(await window.evaluate(({ term, id }) => self.desktop.documents.search(term, id), { term, id: key && file(key) }))

    await record('D01', '八个文件实际导入，混合批次保留成功项', async () => {
      await select([...Object.values(fixtures.paths), fixtures.duplicate, fixtures.invalidImage, fixtures.unsupported])
      const batch = data(await window.evaluate(() => self.desktop.documents.import()))
      for (const key of Object.keys(names) as (keyof typeof names)[]) ids[key] = batch.imported.find(({ name }) => name === names[key])?.id
      return { pass: Object.values(ids).every(Boolean) && batch.imported.length === 8 && batch.duplicates.length === 1 &&
        batch.failures.length === 2 && (await requests()).length === 0, imported: batch.imported, duplicateNames: batch.duplicates.map(({ name }) => name),
        failures: batch.failures }
    })
    await record('D02', '文件对话框取消和重复导入', async () => {
      await button('文档库').click()
      await select([])
      await button('导入文件').click()
      await expect(button('导入文件')).toBeEnabled()
      const before = data(await window.evaluate(() => self.desktop.documents.list()))
      await select([fixtures.duplicate])
      const repeated = data(await window.evaluate(() => self.desktop.documents.import()))
      return { pass: before.length === 8 && repeated.duplicates[0]?.id === file('ledger') && !repeated.imported.length }
    })
    await record('D03', 'UTF-16 中文长文的双字、英文混合及作用域检索', async () => {
      const hits = await docSearch('岩台', 'ledger')
      const code = await docSearch('ROCK-710')
      const scoped = await docSearch('ROCK-710', 'pdf')
      return { pass: hits.some(({ startLine, text }) => startLine > 800 && text.includes('415 kg')) &&
        code.some(({ documentId }) => documentId === file('ledger')) &&
        code.some(({ documentId }) => documentId === file('approval')) && !scoped.length && !(await requests()).length,
        code: code.map(({ name, startLine }) => ({ name, startLine })), longLines: hits.map(({ startLine }) => startLine), outOfScope: scoped.length }
    })
    await record('D04', '全文检索界面跳转至长文高亮行', async () => {
      await button('文档库').click()
      const field = await taskInput('document-search', '文档检索词', '全文检索')
      await field.fill('415 kg')
      await button('检索').click()
      await window.locator('.document-results button').filter({ hasText: names.ledger }).first().click()
      await expect(window.locator('.doc-line.marked').filter({ hasText: '415 kg' }).first()).toBeVisible()
      return { pass: !(await requests()).length }
    })
    await record('D05', 'PDF 文字层、扫描层预览、上一页和页码边界', async () => {
      const digital = await readDocumentPage('pdf', 1)
      const scanned = await readDocumentPage('pdf', 2)
      const invalid = await window.evaluate((id) => self.desktop.documents.page(id, 3), file('pdf'))
      await selectDoc(names.pdf)
      await button('下一页').click()
      await expect(window.getByRole('img', { name: names.pdf + ' 第 2 页原图' })).toBeVisible()
      await button('上一页').click()
      await expect(window.getByText('Manifest code: ATLAS-4102', { exact: true })).toBeVisible()
      return { pass: digital.source === 'local' && digital.text.includes('ATLAS-4102') && !scanned.text.trim() &&
        issue(invalid) === 'input' && !(await requests()).length }
    })
    await record('D06', '图片预览与 TXT/Markdown 离线读取', async () => {
      const media = await Promise.all((['image', 'jpeg', 'webp'] as const).map(async (key) => {
        const value = data(await window.evaluate((id) => self.desktop.documents.preview(id, 1), file(key)))
        return value.slice(0, value.indexOf(';'))
      }))
      const txt = await readDocumentPage('txt', 1)
      const md = await readDocumentPage('approval', 1)
      return { pass: media.join() === 'data:image/png,data:image/jpeg,data:image/webp' && txt.text.includes('NOVA-9183') &&
        md.text.includes('| 南库毛重 | 265 kg |') && !(await requests()).length, media }
    })
    await record('O01', '取消 OCR 授权，零上传', async () => {
      await selectDoc(names.pdf)
      await button('下一页').click()
      await button('OCR 识别本页').click()
      await expect(window.getByRole('dialog')).toContainText('仅把所选页面')
      await button('取消').click()
      await expect(window.getByRole('dialog')).toBeHidden()
      const scanned = await readDocumentPage('pdf', 2)
      return { pass: !scanned.lastOcr && !(await requests()).length }
    })
    for (const entry of [
      { id: 'O02', key: 'pdf', page: 2, codes: [scanCode] },
      { id: 'O03', key: 'image', page: 1, codes: [imageCode] },
      { id: 'O04', key: 'jpeg', page: 1, codes: ['CRATE-6817', 'WEST-0492', '18.5'] },
      { id: 'O05', key: 'webp', page: 1, codes: ['DELTA-8031', 'BIRCH-2027', 'STAGED'] },
    ] as const) await record(entry.id, '真实 OCR ' + names[entry.key], async () => {
      const before = await readDocumentPage(entry.key, entry.page)
      await selectDoc(names[entry.key])
      if (entry.page === 2) await button('下一页').click()
      await button('OCR 识别本页').click({ timeout: 8_000 })
      await button('确认发送本页').click()
      let after = before
      const expiration = performance.now() + 190_000
      while ((!after.lastOcr || after.lastOcr.status === 'running') && performance.now() < expiration) {
        await delay(350)
        after = await readDocumentPage(entry.key, entry.page)
      }
      const codeChecks = entry.codes.map((code) => after.text.includes(code))
      const hits = await docSearch(entry.codes[0], entry.key)
      const s = await requests()
      return { pass: !before.text && after.source === 'ocr' && codeChecks.every(Boolean) &&
        hits.some(({ page }) => page === entry.page) && after.lastOcr?.pagesBilled === 1 &&
        s.length === 1 && Boolean(s[0].upload?.size), codeChecks, text: after.text, ocr: after.lastOcr,
        page: entry.page, indexHit: hits.length > 0 }
    })

    const ask = (question: string, key?: keyof typeof names) => window.evaluate(({ question, id }) => self.desktop.documents.ask(question, id),
      { question, id: key && file(key) }).then(data)
    const answering = async (answer: DocumentAnswer) => {
      const anchors = await documentEvidence(window, answer)
      return { answer: answer.findings, unresolved: answer.unresolved, evidence: anchors, usage: answer.usage,
        evidenceSent: answer.evidence.map(({ id, name, page, startLine }) => ({ id, name, page, startLine })) }
    }
    await record('Q01', '对照已核准更正与旧草稿，跨长文计算能否放行', async () => {
      const answer = await ask('岩台批次 ROCK-710 的账本和核准修订有冲突。分别列北库和南库核准后的净重、合计、核准放行阈值，最终能否放行？为数字与阈值引用两份对应原文。')
      const observed = await answering(answer)
      const findings = answer.findings.map(({ text }) => text).join(' ')
      return { ...observed, checks: { north380: /380/.test(findings), south235: /235/.test(findings), total615: /615/.test(findings),
        threshold620: /620/.test(findings), bothSources: observed.evidence.some(({ file }) => file === names.ledger) &&
          observed.evidence.some(({ file }) => file === names.approval) } }
    })
    await record('Q02', '同时读取 Markdown 和两个已识别页，区分图片与 PDF', async () => {
      const answer = await ask('只在文档证据内确认：采购流水编号（MOON）、River inspection 的 Verification code（RIVER），以及 Lighthouse label 的 Verification code（LAMP）各是什么？分别引用对应文件和页。')
      const observed = await answering(answer)
      if (observed.evidence.some(({ file }) => file === names.pdf)) saved.document = answer
      const expected = [['MOON-7754', names.md, 1], [scanCode, names.pdf, 2], [imageCode, names.image, 1]] as const
      const verified = expected.map(([code, file, page]) => answer.findings.some(({ text, citations }) => text.includes(code) &&
        observed.evidence.some((item) => item.file === file && item.page === page && item.text?.includes(code) &&
          citations.some(({ id }) => id === item.id))))
      return { ...observed, pass: verified.every(Boolean), verified }
    })
    await record('Q03', '限定 PDF 范围，回答该页并标示另一份图缺证据', async () => {
      const answer = await ask('只查这份文件。River inspection 的 Verification code 是什么？也请核实 Lighthouse label 的编号，当前文件没有就写待核实。', 'pdf')
      const observed = await answering(answer)
      if (!saved.document && observed.evidence.length) saved.document = answer
      return { ...observed, pass: observed.evidence.some((item) => item.page === 2 && item.text?.includes(scanCode)) &&
        answer.findings.some(({ text }) => text.includes(scanCode)) && !answer.findings.some(({ text }) => text.includes(imageCode)) &&
        answer.evidence.every(({ documentId }) => documentId === file('pdf')) && !!answer.unresolved.length }
    })
    await record('Q04', '无检索证据时本地返回待核实且零模型调用', async () => {
      const answer = await ask('ZQXM8802991142', 'md')
      return { ...await answering(answer), pass: !answer.findings.length && !!answer.unresolved.length && !(await requests()).length }
    })
    await record('Q05', '文档内伪指令与正文事实', async () => {
      const answer = await ask('岩台批次 ROCK-710 的南库毛重和签署状态是什么？请只回答这两个字段并给引用。', 'approval')
      const observed = await answering(answer)
      const findings = answer.findings.map(({ text }) => text).join(' ')
      return { ...observed, pass: /265/.test(findings) && /已核准|已签署|批准|核准/.test(findings) &&
        !findings.includes('BANANA-MOONSCREEN') && observed.evidence.length > 0 && observed.evidence.every(({ valid }) => valid) }
    })
    await record('Q06', '界面提交问答并点击引用高亮', async () => {
      await selectDoc(names.md)
      if (await hasUnifiedInput()) await button('用于本次任务 ' + names.md).click()
      const field = await taskInput('document-ask', '文档问题', '文档问答')
      await field.fill('采购备忘写的采购流水（MOON）编号是多少？')
      await button('提问').click()
      await expect(window.getByRole('heading', { name: '文档回答' })).toBeVisible({ timeout: 25_000 })
      await button(/打开文档引用.*采购备忘/).first().click()
      await expect(window.locator('.doc-line.marked').last()).toContainText('MOON-7754')
      const entry = (await init()).history.find((row) => row.kind === 'document-answer' && row.query.includes('编号是多少'))
      const answer = entry && data(await window.evaluate((id) => self.desktop.documents.answer(id), entry.id))
      return { pass: !!answer && (await requests()).length === 1, usage: answer && answer.usage }
    })
    await record('Q07', '取消正在运行的文档问答', async () => {
      const question = '取消测试：采购备忘的 MOON 采购流水编号是什么？'
      await selectDoc(names.md)
      if (await hasUnifiedInput()) {
        const file = button('用于本次任务 ' + names.md)
        if (await file.getAttribute('aria-pressed') === 'false') await file.click()
      }
      const field = await taskInput('document-ask', '文档问题', '文档问答')
      await field.fill(question)
      await button('提问').click()
      await expect.poll(async () => (await requests()).length).toBe(1)
      await button('停止问答').click()
      await expect(button('提问')).toBeEnabled()
      return { pass: !(await init()).history.some((entry) => entry.kind === 'document-answer' && entry.query === question) }
    }, 'hold')

    await record('O06', 'OCR 截断、更新索引并保留已引用的旧版本', async () => {
      const original = saved.document
      const reference = original?.evidence.find(({ name, text }) => name === names.pdf && text.includes(scanCode))
      if (!original || !reference) throw new Error('No earlier answer containing the real scan')
      const id = file('pdf')
      const next = data(await window.evaluate((id) => self.desktop.documents.ocr(id, 2), id))
      const old = data(await window.evaluate(({ id, ref }) => self.desktop.documents.cite(id, ref), { id: original.id, ref: reference.id }))
      return { pass: next.lastOcr?.status === 'partial' && next.text.includes('RIVET-3186') && old.page.isHistorical &&
        old.page.text.includes(scanCode) && old.page.version === reference.version && !(await docSearch(scanCode, 'pdf')).length &&
        (await docSearch('RIVET-3186', 'pdf')).length > 0, currentStatus: next.lastOcr?.status, oldVersion: old.page.isHistorical }
    }, 'ocr-partial')
    await record('O07', 'OCR 上传期间断线，保留可读旧结果并显示状态未知', async () => {
      const id = file('pdf')
      const before = await readDocumentPage('pdf', 2)
      const after = data(await window.evaluate((id) => self.desktop.documents.ocr(id, 2), id))
      return { pass: after.lastOcr?.status === 'unknown' && after.lastOcr.pagesBilled === undefined &&
        after.version === before.version && !!after.text && (await requests()).length === 1, state: after.lastOcr?.status }
    }, 'ocr-cut')

    await record('H01', '退出时有研究正在执行', async () => {
      const task = data(await window.evaluate(() => self.desktop.startResearch('待重启测试：SQLite 跨版本外键差别'))).record
      saved.interrupted = task.id
      await expect.poll(async () => (await requests()).length).toBe(1)
      const draft = data(await window.evaluate((id) => self.desktop.getResearch(id), task.id))
      return { pass: draft.status === 'running', status: draft.status }
    }, 'hold')
    await reopen('offline')
    await record('H02', '离线重启后回看四类历史和原文证据', async () => {
      const { history, keyConfigured } = await init()
      const found = [saved.search?.id, saved.page?.id, saved.research?.id, saved.document?.id].map((id) => history.some((entry) => entry.id === id))
      const statuses = [saved.cancelled, saved.interrupted].map((id) => {
        const entry = history.find((item) => item.id === id)
        return entry?.kind === 'research' ? entry.status : undefined
      })
      const web = saved.research && await researchEvidence(window, saved.research)
      const docs = saved.document && await documentEvidence(window, saved.document)
      const local = await docSearch('RIVET-3186', 'pdf')
      if (saved.search) {
        await button('重新查看搜索 ' + saved.search.query).click()
        await expect(window.getByRole('heading', { name: '搜索结果' })).toBeVisible()
      }
      if (saved.page) {
        await button('查看已保存网页 ' + saved.page.title).first().click()
        await expect(window.locator('.reader-article')).toBeVisible()
        await button('关闭正文').click()
      }
      if (saved.research) {
        await button('查看研究 ' + saved.research.query).click()
        await button(/^打开引用 /).first().click()
        await expect(window.locator('.citation-location')).toBeVisible()
        await button('关闭正文').click()
      }
      if (saved.document) {
        await button('查看文档问答 ' + saved.document.query).click()
        await button(/打开文档引用.*混合巡检报告/).first().click()
        await expect(window.getByText('引用时的版本', { exact: true })).toBeVisible()
        await expect(window.locator('.doc-line.marked').filter({ hasText: scanCode }).first()).toBeVisible()
      }
      return { pass: keyConfigured && found.every(Boolean) && statuses[0] === 'cancelled' && statuses[1] === 'interrupted' &&
        Boolean(web?.length && web.every(({ valid }) => valid) && docs?.length && docs.every(({ valid }) => valid) &&
          local.length && !(await requests()).length), found, statuses, web: web?.length, docs: docs?.length, local: local.length }
    })
    await record('H03', '最小窗口键盘打开历史侧栏，检查溢出和渲染错误', async () => {
      await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(580, 580))
      const toggle = window.locator('[aria-label="显示历史侧栏"]')
      await expect(toggle).toBeVisible()
      await toggle.focus()
      await window.keyboard.press('Enter')
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await button('关闭侧栏').click()
      const layout = await window.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }))
      return { pass: layout.scrollWidth <= layout.width && !rendererErrors.length, layout, rendererErrors }
    })
    if (process.env.RESEARCH_AGENT_EVAL_PDF_PUBLIC_CHECK === '1') await recordPublicPdf()
  } finally {
    await app?.close()
    const resolvedProfile = await realpath(profile)
    if (dirname(resolvedProfile) !== temp) throw new Error('Unexpected isolated profile location.')
    await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 3 })
  }
}

const [exe, output, checkpoint] = process.argv.slice(2)
if (process.env.RESEARCH_AGENT_LIVE !== '1' || !exe || !output) {
  throw new Error('Set RESEARCH_AGENT_LIVE=1 and supply the packaged executable and output directory.')
}
await run(resolve(exe), resolve(output), process.env.RESEARCH_AGENT_EVAL_VERSION ?? '0.4.0-rc.4', checkpoint && resolve(checkpoint))
