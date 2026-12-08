import { _electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { WorkspaceStore } from '../../src/database/store'
import { originalQuery, page as snapshot, results } from '../fixtures/web'
import { finalRound, firstSource, firstText, fixturePages, gap, modelRounds, question, secondSource, secondText, supplement } from '../fixtures/research'
import { imageCode, mdCode, names, pdfCode, scanCode, writeDocumentFixtures } from '../fixtures/documents'
import { flashEvents } from '../fixtures/flash-stream'
import { closingQuestion, longQuestion, openingQuestion } from '../fixtures/long-question'

const fixtureKey = 'sk-fixture-only-never-sent-to-deepseek'

test('answers a 10,000-character document question, then resumes its final topic after restart', async ({}, info) => {
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent long question '))
  const files = ['审批说明.txt', '交接说明.txt', '格式错误.zip'].map((name) => join(profile, name))
  await writeFile(files[0], 'ALPHA-CHECK 审批代号是 APR-1359。', 'utf8')
  await writeFile(files[1], 'OMEGA-CHECK 交接代号是 RIVER-7428。', 'utf8')
  await writeFile(files[2], '不支持的扩展名', 'utf8')
  const followup = '最后问的那个编号再给我一次。'
  let app: ElectronApplication | undefined

  try {
    for (const reopened of [false, true]) {
      app = await launch(profile)
      await app.evaluate(({ dialog, net }, fixture) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: fixture.files })
        net.fetch = async (target, options) => {
          if (!String(target).endsWith('/chat/completions')) return new Response(null, { status: 400 })
          const body = JSON.parse(String(options?.body))
          const payload = JSON.parse(body.messages[1].content)
          const alpha = payload.evidence.find((item: { text: string }) => item.text.includes('APR-1359'))
          const omega = payload.evidence.find((item: { text: string }) => item.text.includes('RIVER-7428'))
          if (!omega || (fixture.reopened
            ? payload.question !== fixture.followup || !payload.previous?.[0]?.question.endsWith(fixture.tail)
            : !alpha || payload.question !== fixture.question || payload.focuses.length !== 2 || body.max_tokens <= 2600)) {
            return new Response(null, { status: 400 })
          }
          const findings = [
            ...(!fixture.reopened ? [{ text: '审批代号是 APR-1359。', citations: [{ id: alpha.id }] }] : []),
            { text: fixture.reopened ? '末尾的代号是 RIVER-7428。' : '交接代号是 RIVER-7428。', citations: [{ id: omega.id }] },
          ]
          const frame = { choices: [{ index: 0, delta: { content: JSON.stringify({ findings, unresolved: [] }) }, finish_reason: 'stop' }] }
          return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
        }
      }, { files, question: longQuestion, tail: closingQuestion, followup, reopened })
      const window = await app.firstWindow()
      const input = window.getByRole('textbox', { name: '搜索或提问' })
      const final = window.getByRole('tabpanel', { name: '问答结果' })
      if (!reopened) {
        await window.getByRole('button', { name: '设置', exact: true }).click()
        await window.getByLabel('API Key', { exact: true }).fill(fixtureKey)
        await window.getByRole('button', { name: '保存 API Key' }).click()
        await window.evaluate(() => {
          const progress: { completed: number; total: number }[] = []
          self.desktop.documents.onImportProgress((event) => progress.push(event))
          Reflect.set(window, 'longInputImportProgress', progress)
        })
        await window.getByRole('button', { name: '添加文件', exact: true }).click()
        await expect(window.getByRole('alert')).toContainText('格式错误.zip')
        await expect(window.getByRole('list', { name: '本次使用的文件' }).getByRole('listitem')).toHaveCount(2)
        expect(await window.evaluate(() => Reflect.get(window, 'longInputImportProgress'))).toEqual(
          [0, 1, 2, 3].map((completed) => ({ completed, total: 3 })))
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(690, 740))
        await input.fill(longQuestion + '外')
        await input.press('Enter')
        await expect(window.getByRole('alert')).toContainText('文档问题最多 10,000')
        await input.fill(longQuestion)
        await expect(window.getByLabel('任务类型')).toHaveText('自动·问文档')
        await expect(window.getByLabel('10000 个字符，上限 10000')).toHaveText('10,000/10,000')
        await window.getByRole('button', { name: '展开输入区' }).click()
        await expect(window.getByRole('button', { name: '收起输入区' })).toHaveAttribute('aria-expanded', 'true')
        expect(await window.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await input.evaluate((element) => { element.scrollTop = 0 })
        await window.screenshot({ path: info.outputPath('long-composer.png') })
        await input.press('Enter')
        await expect(final.getByText(/审批代号是 APR-1359/)).toBeVisible()
        await expect(final.getByText(/交接代号是 RIVER-7428/)).toBeVisible()
      } else {
        await window.getByRole('button', { name: new RegExp(`^查看文档问答 ${openingQuestion}`) }).click()
        const reveal = window.getByRole('button', { name: '展开完整问题' })
        await expect(reveal).toHaveAttribute('aria-expanded', 'false')
        await reveal.click()
        await expect(window.locator('.prompt-bubble').getByText(longQuestion, { exact: true })).toBeVisible()
        await window.getByRole('button', { name: '收起问题' }).click()
        await input.fill(followup)
        await input.press('Enter')
        await expect(final.getByText(/末尾的代号是 RIVER-7428/)).toBeVisible()
      }
      await final.getByRole('button', { name: /打开文档引用.*交接说明/ }).click()
      await expect(window.locator('.doc-line.marked')).toContainText('RIVER-7428')
      await app.close()
      app = undefined
    }
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('a search request with a reference link keeps researching after the planner stops', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent linked search '))
  let app: ElectronApplication | undefined
  const prompt = `搜索和 ${firstSource.url} 类似的公开数据库文档。`
  try {
    app = await launch(profile)
    await app.evaluate(({ net }, fixture) => {
      let round = 0
      net.fetch = async (target, options) => {
        const url = String(target)
        const body = JSON.parse(String(options?.body))
        if (url.endsWith('/fetch')) return Response.json(fixture.pages[body.url])
        if (url.endsWith('/search')) return Response.json({ results: [fixture.secondary] })
        if (body.tools) {
          if (round++ === 0) return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null,
            tool_calls: [{ id: 'read-provided', type: 'function', function: { name: 'read_web', arguments: '{"sourceId":"S1","focus":"SQLite"}' } }] } }] })
          return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: null } }] })
        }
        const { evidence } = JSON.parse(body.messages[1].content)
        const citation = evidence.find((item: { text: string }) => item.text === fixture.quoted)
        if (!citation) return new Response(null, { status: 400 })
        const answer = JSON.stringify({ findings: [{ text: '找到了可以对照的 PostgreSQL 官方文档。', citations: [{ id: citation.id }] }], unresolved: [] })
        const frame = { choices: [{ index: 0, delta: { content: answer }, finish_reason: 'stop' }] }
        return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
      }
    }, { pages: fixturePages, secondary: secondSource, quoted: secondText })
    const window = await app.firstWindow()
    await window.getByRole('button', { name: '设置', exact: true }).click()
    await window.getByLabel('API Key', { exact: true }).fill(fixtureKey)
    await window.getByRole('button', { name: '保存 API Key' }).click()
    const input = window.getByRole('textbox', { name: '搜索或提问' })
    await input.fill(prompt)
    await expect(window.getByLabel('任务类型')).toHaveText('自动·研究')
    await input.press('Enter')
    await expect(window.getByText('找到了可以对照的 PostgreSQL 官方文档。', { exact: false })).toBeVisible()
    await window.getByRole('button', { name: /^研究过程/ }).click()
    await expect(window.getByText('按原问题寻找其他来源', { exact: true })).toBeVisible()
    await expect(window.getByText('搜索 1', { exact: true })).toBeVisible()
    await expect(window.getByText('正文 2', { exact: true })).toBeVisible()
    await window.getByRole('button', { name: /打开引用 1 PostgreSQL/ }).click()
    await expect(window.locator('[data-citation-passage]')).toHaveText(secondText)
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('drops a real Windows file into the composer and indexes it locally', async ({}, info) => {
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent drag and drop '))
  const path = join(profile, '拖入的验收资料.txt')
  await writeFile(path, '公开验收样本\n风荷的记录编号是 DROP-1024。', 'utf8')
  let app: ElectronApplication | undefined
  try {
    app = await launch(profile)
    const window = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(690, 740))
    const input = window.getByRole('textbox', { name: '搜索或提问' })
    await expect(input).toBeEnabled()
    const bounds = (await input.boundingBox())!
    const session = await window.context().newCDPSession(window)
    const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    const drag = { ...point, data: { items: [], files: [path], dragOperationsMask: 1 } }
    await session.send('Input.dispatchDragEvent', { ...drag, type: 'dragEnter' })
    await session.send('Input.dispatchDragEvent', { ...drag, type: 'dragOver' })
    await expect(window.getByText('松开以添加文件')).toBeVisible()
    expect(await window.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await window.screenshot({ path: info.outputPath('file-drop-preview.png') })
    await session.send('Input.dispatchDragEvent', { ...drag, type: 'drop' })
    await expect(window.getByRole('button', { name: '阅读附件 拖入的验收资料.txt' })).toBeVisible()
    await expect(window.getByText('松开以添加文件')).toBeHidden()
    await input.fill('在文档里搜 风荷')
    await input.press('Enter')
    await expect(window.getByText(/风荷的记录编号是 DROP-1024/)).toBeVisible()
    const forged = await window.evaluate(() => self.desktop.documents.importDropped([new File(['仅来自页面'], '伪造附件.txt')]))
    expect(forged).toMatchObject({ ok: false, issue: { code: 'input' } })
    await window.screenshot({ path: info.outputPath('file-drop-indexed.png') })
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('continues and restores a research chat with original snapshot citations', async ({}, info) => {
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent threaded research '))
  const source = 'https://example.org/olive'
  const first = `请查证 ${source} 的测试档案，给出编号。`
  const next = '那它的编号是什么'
  const resumed = '把它的编号再列一次'
  const content = '测试档案的编号是 OLIVE-4821。'
  let app: ElectronApplication | undefined
  try {
    app = await launch(profile)
    for (const restart of [false, true]) {
      await app.evaluate(({ net }, fixture) => {
        Reflect.set(net, 'threadFixtureReads', 0)
        net.fetch = async (target, options) => {
          const url = String(target)
          const body = JSON.parse(String(options?.body))
          if (new Headers(options?.headers).get('Authorization') !== `Bearer ${fixture.key}`) return new Response(null, { status: 401 })
          if (url.endsWith('/fetch') && body.url === fixture.source && !fixture.restart) {
            Reflect.set(net, 'threadFixtureReads', Number(Reflect.get(net, 'threadFixtureReads')) + 1)
            return Response.json({ title: 'Olive 测试档案', content: fixture.content })
          }
          if (!url.endsWith('/chat/completions')) return new Response(null, { status: 400 })
          if (body.tools) {
            if (body.messages[1].content !== fixture.first && !body.messages[2].content.includes(fixture.content)) {
              return new Response(null, { status: 400 })
            }
            return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: null } }] })
          }
          const payload = JSON.parse(body.messages[1].content)
          const evidence = payload.evidence.find((item: { text: string }) => item.text === fixture.content)
          if (!evidence || (payload.question !== fixture.first && !payload.previous?.some((turn: { question: string }) => turn.question === fixture.first))) {
            return new Response(null, { status: 400 })
          }
          const answer = JSON.stringify({ findings: [{ text: `档案编号 OLIVE-4821（${payload.question}）`, citations: [{ id: evidence.id }] }], unresolved: [] })
          const frame = { choices: [{ index: 0, delta: { content: answer }, finish_reason: 'stop' }] }
          return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
        }
      }, { key: fixtureKey, source, first, content, restart })
      const window = await app.firstWindow()
      const input = window.getByRole('textbox', { name: '搜索或提问' })
      if (!restart) {
        await window.getByRole('button', { name: '设置', exact: true }).click()
        await window.getByLabel('API Key', { exact: true }).fill(fixtureKey)
        await window.getByRole('button', { name: '保存 API Key' }).click()
        await input.fill(first)
        await input.press('Enter')
        await expect(window.getByText(`档案编号 OLIVE-4821（${first}）`)).toBeVisible()
        await input.fill(next)
        await expect(window.getByLabel('任务类型')).toHaveText('自动·研究')
      } else {
        await window.getByRole('button', { name: `查看研究 ${first}` }).click()
        await expect(window.getByRole('button', { name: first, exact: true })).toBeVisible()
        await expect(window.getByText(`档案编号 OLIVE-4821（${next}）`)).toBeVisible()
        await input.fill(resumed)
      }
      await input.press('Enter')
      await expect(window.getByText(`档案编号 OLIVE-4821（${restart ? resumed : next}）`)).toBeVisible()
      await expect(window.getByRole('button', { name: `查看研究 ${first}` })).toHaveCount(1)
      await window.getByRole('button', { name: /打开引用 1 Olive/ }).click()
      await expect(window.locator('[data-citation-passage]')).toHaveText(content)
      expect(await app.evaluate(({ net }) => Reflect.get(net, 'threadFixtureReads'))).toBe(restart ? 0 : 1)
      if (restart) {
        const older = window.getByRole('button', { name: first, exact: true })
        await older.press('Space')
        await expect(older).toHaveAttribute('aria-expanded', 'true')
        await expect(window.getByText(`档案编号 OLIVE-4821（${first}）`)).toBeVisible()
        await window.screenshot({ path: info.outputPath('conversation-restored.png') })
        await window.getByRole('button', { name: '关闭正文', exact: true }).click()
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(690, 740))
        expect(await window.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await window.screenshot({ path: info.outputPath('conversation-compact.png') })
        await window.getByRole('button', { name: '显示历史侧栏' }).click()
        await window.getByRole('button', { name: '新建任务' }).click()
        await input.fill('继续')
        await expect(window.getByLabel('任务类型')).toHaveText('自动·搜网页')
      } else {
        await app.close()
        app = await launch(profile)
      }
    }
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('document follow-ups reuse their scope and keep removed files out of new prompts', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent threaded documents '))
  const files = [join(profile, 'Olive.txt'), join(profile, 'Cedar.txt')]
  await writeFile(files[0], '项目编号 OLIVE-4821，所属小组海松。', 'utf8')
  await writeFile(files[1], '项目编号 CEDAR-5293，所属小组岚峰。', 'utf8')
  const first = '项目编号是什么？'
  const next = '那它们呢'
  let app: ElectronApplication | undefined
  try {
    app = await launch(profile)
    await app.evaluate(({ dialog, net }, fixture) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: fixture.files })
      net.fetch = async (target, options) => {
        if (!String(target).endsWith('/chat/completions')) return new Response(null, { status: 400 })
        const body = JSON.parse(String(options?.body))
        const input = JSON.parse(body.messages[1].content)
        const cedar = input.evidence.find((item: { name: string }) => item.name === 'Cedar.txt')
        const olive = input.evidence.find((item: { name: string }) => item.name === 'Olive.txt')
        const followup = input.question === fixture.next
        const scoped = input.question === '仅查项目编号'
        if (!olive || (scoped ? cedar || input.previous : !cedar) || (followup && input.previous?.[0]?.question !== fixture.first)) {
          return new Response(null, { status: 400 })
        }
        const text = scoped ? '只查 Olive' : followup ? '两个项目仍在范围内' : '已取得两个项目编号'
        const answer = JSON.stringify({ findings: [{ text, citations: [{ id: olive.id }] }], unresolved: [] })
        const frame = { choices: [{ index: 0, delta: { content: answer }, finish_reason: 'stop' }] }
        return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
      }
    }, { files, first, next })
    const window = await app.firstWindow()
    await window.getByRole('button', { name: '设置', exact: true }).click()
    await window.getByLabel('API Key', { exact: true }).fill(fixtureKey)
    await window.getByRole('button', { name: '保存 API Key' }).click()
    await window.getByRole('button', { name: '添加文件', exact: true }).click()
    await expect(window.getByRole('button', { name: '阅读附件 Cedar.txt' })).toBeVisible()
    const input = window.getByRole('textbox', { name: '搜索或提问' })
    const finalAnswer = window.getByRole('tabpanel', { name: '问答结果' })
    for (const [question, answer] of [[first, '已取得两个项目编号'], [next, '两个项目仍在范围内']]) {
      await input.fill(question)
      await input.press('Enter')
      await expect(finalAnswer.getByText(answer, { exact: false })).toBeVisible()
    }
    await window.getByRole('button', { name: '移除附件 Cedar.txt' }).click()
    await input.fill('仅查项目编号')
    await input.press('Enter')
    await expect(finalAnswer.getByText('只查 Olive', { exact: false })).toBeVisible()
    await app.close()
    app = await launch(profile)
    const restored = await app.firstWindow()
    await restored.getByRole('button', { name: `查看文档问答 ${first}` }).click()
    await expect(restored.getByRole('button', { name: '阅读附件 Olive.txt' })).toBeVisible()
    await expect(restored.getByRole('button', { name: '阅读附件 Cedar.txt' })).toHaveCount(0)
    await restored.getByRole('button', { name: next, exact: true }).click()
    await restored.getByRole('button', { name: /打开文档引用 1 Olive/ }).first().click()
    await expect(restored.locator('.doc-line.marked')).toContainText('OLIVE-4821')
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})

async function launch(profile: string) {
  const executablePath = process.env.RESEARCH_AGENT_E2E_EXE
  return _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : [resolve('.')]), `--user-data-dir=${profile}`],
  })
}

async function useFixtures(app: ElectronApplication) {
  await app.evaluate(({ net }, fixture) => {
    net.fetch = async (target, options) => {
      const url = String(target)
      const body = JSON.parse(String(options?.body))
      if (new Headers(options?.headers).get('Authorization') !== `Bearer ${fixture.key}`) return new Response(null, { status: 401 })
      if (url === 'https://api.deepseek.com/v1/tools/search' && body.query === fixture.query) return Response.json({ results: fixture.results })
      if (url === 'https://api.deepseek.com/v1/tools/fetch' && body.url === fixture.results[0].url) return Response.json(fixture.snapshot)
      return new Response(null, { status: 400 })
    }
  }, { key: fixtureKey, query: originalQuery, results, snapshot })
}

test('search and read in Electron, then reopen saved history using a new process', async ({}, info) => {
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent e2e '))
  let app: ElectronApplication | undefined
  const failures: string[] = []
  try {
    app = await launch(profile)
    expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(profile)
    if (process.env.RESEARCH_AGENT_E2E_EXE) expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true)
    expect(await app.evaluate(() => {
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite')!
      const sqlite = new DatabaseSync(':memory:')
      try {
        sqlite.exec("CREATE VIRTUAL TABLE sample USING fts5(body, tokenize='trigram')")
        sqlite.prepare('INSERT INTO sample VALUES (?)').run('中文正文检索')
        return sqlite.prepare('SELECT count(*) AS hits FROM sample WHERE sample MATCH ?').get('正文检')?.hits
      } finally {
        sqlite.close()
      }
    })).toBe(1)
    await useFixtures(app)
    const window = await app.firstWindow()
    window.on('pageerror', (error) => failures.push(error.message))
    window.on('console', (message) => { if (message.type() === 'error') failures.push(message.text()) })
    await expect(window.getByRole('heading', { name: '想查些什么？' })).toBeVisible()
    expect(await window.evaluate(() => {
      const bounds = document.querySelector('.workspace')!.getBoundingClientRect()
      const overlay = (navigator as Navigator & { windowControlsOverlay: {
        visible: boolean; getTitlebarAreaRect(): DOMRect
      } }).windowControlsOverlay
      const title = overlay.getTitlebarAreaRect()
      return bounds.x === 0 && bounds.y === 0 && bounds.width === innerWidth &&
        overlay.visible && title.width < innerWidth && Math.abs(title.height - 46) <= 2
    })).toBe(true)
    const input = window.getByRole('textbox', { name: '搜索或提问' })
    const taskMode = window.getByLabel('任务类型')
    await expect(window.getByRole('textbox')).toHaveCount(1)
    await window.screenshot({ path: info.outputPath('01-workspace.png') })
    await window.getByRole('button', { name: '设置', exact: true }).click()
    await window.mouse.click(25, 92)
    await expect(window.getByRole('dialog', { name: '设置' })).toBeHidden()
    await expect(window.getByRole('button', { name: '设置', exact: true })).toBeFocused()
    await window.getByRole('button', { name: '设置', exact: true }).click()
    await window.getByLabel('API Key', { exact: true }).fill(fixtureKey)
    await window.getByRole('button', { name: '保存 API Key' }).click()
    await expect(window.getByText('API Key 已保存在本机。')).toBeVisible()
    await window.keyboard.press('Control+l')
    await expect(input).toBeFocused()
    await input.fill(results[0].url)
    await expect(taskMode).toHaveText('自动·读链接')
    await expect(taskMode).toHaveAccessibleDescription('自动识别为读取链接')
    await input.press('Enter')
    await expect(window.getByText('保留网页的正文快照。')).toBeVisible()
    await window.getByRole('button', { name: '关闭正文' }).click()
    await input.fill(originalQuery)
    await expect(taskMode).toHaveText('自动·搜网页')
    await input.press('Enter')
    await expect(window.getByText('2 条结果').last()).toBeVisible()
    await expect(input).toHaveValue('')
    await expect(window.locator('.prompt-turn')).toContainText(originalQuery.trim())
    const items = window.locator('.result-title')
    await expect(items).toHaveText(results.map((result) => result.title))
    await items.first().click()
    await expect(window.getByText('保留网页的正文快照。')).toBeVisible()
    expect(await window.locator('.markdown img').count()).toBe(0)
    await window.screenshot({ path: info.outputPath('02-reader.png') })

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(660, 680))
    await expect(window.getByRole('button', { name: '显示历史侧栏' })).toBeVisible()
    expect(await window.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await window.screenshot({ path: info.outputPath('03-compact.png') })
    await app.close()
    app = undefined

    const storageFile = await readFile(join(profile, 'workspace.sqlite'))
    expect(storageFile.includes(Buffer.from(fixtureKey))).toBe(false)

    app = await launch(profile)
    const reopened = await app.firstWindow()
    await expect(reopened.getByRole('button', { name: '设置', exact: true })).toHaveAttribute('data-configured', 'true')
    await reopened.getByRole('button', { name: /重新查看搜索.*SQLite FTS5/ }).click()
    await reopened.getByRole('button', { name: '编辑原始输入' }).click()
    await expect(reopened.getByRole('textbox', { name: '搜索或提问' })).toHaveValue(originalQuery)
    await reopened.getByRole('button', { name: '查看已保存网页 SQLite FTS5 Extension' }).click()
    await expect(reopened.getByText('本地快照')).toBeVisible()
    await expect(reopened.getByText('保留网页的正文快照。')).toBeVisible()
    await reopened.screenshot({ path: info.outputPath('04-reopened.png') })
    expect(failures).toEqual([])
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('research shows gap searches and reopens the cited paragraph after restart', async ({}, info) => {
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent research e2e '))
  let app: ElectronApplication | undefined
  const errors: string[] = []
  try {
    app = await launch(profile)
    await app.evaluate(({ net }, fixture) => {
      let round = 0
      let retryRead = false
      net.fetch = async (target, options) => {
        const url = String(target)
        const body = JSON.parse(String(options?.body))
        if (new Headers(options?.headers).get('Authorization') !== `Bearer ${fixture.key}`) return new Response(null, { status: 401 })
        if (url === 'https://api.deepseek.com/v1/tools/search') {
          return Response.json({ results: [body.query === fixture.supplement ? fixture.secondSource : fixture.firstSource] })
        }
        if (url === 'https://api.deepseek.com/v1/tools/fetch') {
          if (body.url === fixture.secondSource.url && !retryRead) {
            retryRead = true
            return new Response(null, { status: 504, headers: { 'Retry-After': '0' } })
          }
          return Response.json(fixture.pages[body.url])
        }
        if (url === 'https://api.deepseek.com/chat/completions') {
          if (body.tools) return Response.json(fixture.rounds[round++])
          if (!body.stream) return new Response(null, { status: 400 })
          return new Response(new ReadableStream<Uint8Array>({
            start(stream) {
              const bytes = new TextEncoder()
              stream.enqueue(bytes.encode(fixture.final.start))
              Object.assign(net, { releaseFixture: () => { stream.enqueue(bytes.encode(fixture.final.end)); stream.close() } })
            },
          }), { headers: { 'content-type': 'text/event-stream' } })
        }
        return new Response(null, { status: 400 })
      }
    }, { key: fixtureKey, firstSource, secondSource, supplement, pages: fixturePages, rounds: modelRounds,
      final: flashEvents(finalRound, finalRound.choices[0].message.content!.indexOf(firstText) + 9) })

    const window = await app.firstWindow()
    window.on('pageerror', (error) => errors.push(error.message))
    window.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await window.getByRole('button', { name: '设置', exact: true }).click()
    await window.getByLabel('API Key', { exact: true }).fill(fixtureKey)
    await window.getByRole('button', { name: '保存 API Key' }).click()
    const input = window.getByRole('textbox', { name: '搜索或提问' })
    const taskMode = window.getByLabel('任务类型')
    await input.fill(question)
    await expect(taskMode).toHaveText('自动·研究')
    expect((await taskMode.boundingBox())!.width).toBeLessThan(120)
    await taskMode.press('Space')
    const picker = window.getByRole('listbox', { name: '任务类型选项' })
    await expect(picker).toBeVisible()
    expect((await picker.boundingBox())!.width).toBeLessThan(152)
    await window.screenshot({ path: info.outputPath('01-task-picker.png') })
    await window.keyboard.press('ArrowDown')
    await window.keyboard.press('Enter')
    await expect(window.getByRole('button', { name: '搜索', exact: true })).toBeEnabled()
    await taskMode.click()
    await window.mouse.click(360, 135)
    await expect(picker).toBeHidden()
    await taskMode.click()
    await window.getByRole('option', { name: '自动识别', exact: true }).click()
    await window.getByRole('button', { name: '开始研究' }).click()
    await expect(window.locator('.answer-preview')).toContainText(firstText.slice(0, 9))
    await expect(window.getByRole('heading', { name: '研究回答' })).toBeHidden()
    await expect(window.locator('.citation-button')).toHaveCount(0)
    await window.screenshot({ path: info.outputPath('02-streaming-research.png') })
    const processToggle = window.getByRole('button', { name: /^研究过程/ })
    await processToggle.press('Space')
    await expect(processToggle).toHaveAttribute('aria-expanded', 'true')
    await app.evaluate(({ net }) => (net as typeof net & { releaseFixture: () => void }).releaseFixture())
    await expect(window.getByRole('heading', { name: '研究回答' })).toBeVisible()
    await expect(window.locator('.answer-preview')).toHaveCount(0)
    await expect(window.getByText(firstText, { exact: false })).toBeVisible()
    await expect(window.getByText(secondText, { exact: false })).toBeVisible()
    await expect(processToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(window.getByText('补搜缺口', { exact: true })).toBeVisible()
    await expect(window.getByText(gap, { exact: true })).toBeVisible()
    await expect(window.getByText(supplement, { exact: true })).toBeVisible()
    await expect(window.getByText('已重试', { exact: true })).toBeVisible()
    await window.getByRole('button', { name: /打开引用 2 PostgreSQL/ }).click()
    await expect(window.locator('[data-citation-passage]')).toHaveText(secondText)
    await expect(window.getByText('第 3 行', { exact: true })).toBeVisible()
    await window.screenshot({ path: info.outputPath('02-research-citation.png') })

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(660, 680))
    await expect(window.getByRole('button', { name: '显示历史侧栏' })).toBeVisible()
    expect(await window.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await window.screenshot({ path: info.outputPath('03-research-compact.png') })
    await app.close()
    app = undefined

    app = await launch(profile)
    const reopened = await app.firstWindow()
    await reopened.getByRole('button', { name: `查看研究 ${question}` }).click()
    await expect(reopened.getByRole('heading', { name: '研究回答' })).toBeVisible()
    await reopened.getByRole('button', { name: /打开引用 1 SQLite/ }).click()
    await expect(reopened.locator('[data-citation-passage]')).toHaveText(firstText)
    await expect(reopened.getByText('本地快照', { exact: true })).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('imports real local file formats, OCRs a selected page and restores document citations', async ({}, info) => {
  test.setTimeout(85_000)
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent document e2e '))
  const paths = writeDocumentFixtures(join(profile, '验收文件'))
  const text = 'River inspection 的 Verification code 和采购流水编号分别是什么？'
  let app: ElectronApplication | undefined
  const errors: string[] = []
  try {
    app = await launch(profile)
    await app.evaluate(({ dialog, net }, data) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: data.paths })
      net.fetch = async (target, options) => {
        if (new Headers(options?.headers).get('Authorization') !== `Bearer ${data.key}`) return new Response(null, { status: 401 })
        if (String(target).endsWith('/v1/tools/ocr')) {
          if (!(options?.body instanceof FormData) || options.body.get('purpose') !== 'rich_layout_recognition') return new Response(null, { status: 400 })
          const image = options.body.get('file') as File
          if (image.type !== 'image/png' || image.size < 100) return new Response(null, { status: 400 })
          const code = image.name === 'page-2.png' ? data.scanCode : image.name === 'scan.png' ? data.imageCode : undefined
          if (!code) return new Response(null, { status: 400 })
          return Response.json({ id: `ocr-${code}`, object: 'ocr.result', purpose: 'rich_layout_recognition', page_count: 1,
            pages: [{ index: 0, text: `River inspection\nVerification code: ${code}`, finish_reason: 'stop' }],
            usage: { input_tokens: 35, output_tokens: 15, total_tokens: 50 } })
        }
        if (String(target).endsWith('/chat/completions')) {
          const body = JSON.parse(String(options?.body))
          const { evidence } = JSON.parse(body.messages[1].content) as { evidence: { id: string; name: string; text: string }[] }
          if (evidence.some((passage) => !data.scope.includes(passage.name))) return new Response(null, { status: 400 })
          const scan = evidence.find((p) => p.text.includes(data.scanCode))
          const note = evidence.find((p) => p.text.includes(data.mdCode))
          if (!scan || !note) return new Response(null, { status: 400 })
          if (!body.stream) return new Response(null, { status: 400 })
          const answer = JSON.stringify({ findings: [
            { text: `River inspection: ${data.scanCode}`, citations: [{ id: scan.id }] },
            { text: `Purchase: ${data.mdCode}`, citations: [{ id: note.id }] },
          ], unresolved: [] })
          const cut = answer.indexOf('River inspection') + 'River inspection'.length
          const chunk = (content: string, reason: string | null = null) =>
            `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: reason }] })}\n\n`
          return new Response(new ReadableStream<Uint8Array>({
            start(stream) {
              const bytes = new TextEncoder()
              const abort = () => stream.error(options?.signal?.reason)
              options?.signal?.addEventListener('abort', abort, { once: true })
              stream.enqueue(bytes.encode(chunk(answer.slice(0, cut))))
              Object.assign(net, { releaseFixture: () => {
                options?.signal?.removeEventListener('abort', abort)
                stream.enqueue(bytes.encode(chunk(answer.slice(cut), 'stop') +
                  'data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":30}}\n\ndata: [DONE]\n\n'))
                stream.close()
              } })
            },
          }), { headers: { 'content-type': 'text/event-stream' } })
        }
        return new Response(null, { status: 400 })
      }
    }, { paths: Object.values(paths), key: fixtureKey, scanCode, imageCode, mdCode, scope: [names.pdf, names.md] })
    const win = await app.firstWindow()
    win.on('pageerror', (error) => errors.push(error.message))
    win.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await win.getByRole('button', { name: '设置', exact: true }).click()
    await win.getByLabel('API Key', { exact: true }).fill(fixtureKey)
    await win.getByRole('button', { name: '保存 API Key' }).click()
    const input = win.getByRole('textbox', { name: '搜索或提问' })
    await input.fill('总结这份文档')
    await win.getByRole('button', { name: '提问', exact: true }).click()
    await expect(win.getByRole('alert')).toContainText('请添加文件')
    await win.getByRole('button', { name: '添加文件', exact: true }).click()
    await expect(win.getByRole('list', { name: '本次使用的文件' }).getByRole('listitem')).toHaveCount(4)
    await input.fill('在文档里搜 风荷')
    await expect(win.getByLabel('任务类型')).toHaveText('自动·搜文档')
    await input.press('Enter')
    await win.locator('.document-results button').filter({ hasText: names.txt }).click()
    await expect(win.locator('.doc-line.marked').last()).toContainText('风荷')
    await win.getByRole('button', { name: `打开文档 ${names.pdf}`, exact: true }).click()
    await expect(win.getByText(`Manifest code: ${pdfCode}`, { exact: true })).toBeVisible()
    await win.getByRole('button', { name: '下一页' }).click()
    await expect(win.getByRole('img', { name: `${names.pdf} 第 2 页原图` })).toBeVisible()
    await win.getByRole('button', { name: 'OCR 识别本页' }).click()
    await win.mouse.click(25, 125)
    await expect(win.getByRole('dialog', { name: '发送本页进行 OCR' })).toBeHidden()
    await win.getByRole('button', { name: 'OCR 识别本页' }).click()
    await win.getByRole('button', { name: '确认发送本页' }).click()
    await expect(win.getByText(`Verification code: ${scanCode}`, { exact: true })).toBeVisible()
    await expect(win.getByText('识别页数 1')).toBeVisible()
    await win.getByRole('button', { name: `打开文档 ${names.image}`, exact: true }).click()
    await expect(win.getByRole('img', { name: `${names.image} 第 1 页原图` })).toBeVisible()
    await win.getByRole('button', { name: 'OCR 识别本页' }).click()
    await win.getByRole('button', { name: '确认发送本页' }).click()
    await expect(win.getByText(`Verification code: ${imageCode}`, { exact: true })).toBeVisible()
    await win.getByRole('button', { name: `移除附件 ${names.image}`, exact: true }).click()
    await win.getByRole('button', { name: `移除附件 ${names.txt}`, exact: true }).click()
    await input.fill(text)
    await expect(win.getByLabel('任务类型')).toHaveText('自动·问文档')
    await input.press('Enter')
    await expect(win.locator('.answer-preview')).toHaveText('River inspection')
    await expect(win.getByRole('heading', { name: '文档回答', exact: true })).toBeHidden()
    await win.getByRole('button', { name: '停止问答' }).click()
    await expect(win.getByText('已停止请求。', { exact: true })).toBeVisible()
    await expect(win.locator('.answer-preview')).toHaveCount(0)
    await expect(win.getByRole('button', { name: `查看文档问答 ${text}` })).toHaveCount(0)
    await input.press('Enter')
    await expect(win.locator('.answer-preview')).toHaveText('River inspection')
    await app.evaluate(({ net }) => (net as typeof net & { releaseFixture: () => void }).releaseFixture())
    await expect(win.getByRole('heading', { name: '文档回答', exact: true })).toBeVisible()
    const documentTabs = win.getByRole('tablist', { name: '文档结果视图' })
    const answerTab = documentTabs.getByRole('tab', { name: '问答结果' })
    const readTab = documentTabs.getByRole('tab', { name: '阅读' })
    await answerTab.focus()
    await answerTab.press('ArrowLeft')
    await expect(readTab).toBeFocused()
    await expect(answerTab).toHaveAttribute('aria-selected', 'true')
    await readTab.press('Enter')
    await expect(readTab).toHaveAttribute('aria-selected', 'true')
    await readTab.press('ArrowRight')
    await answerTab.press('Enter')
    await expect(win.getByRole('heading', { name: '文档回答', exact: true })).toBeVisible()
    await win.screenshot({ path: info.outputPath('01-document-answer.png') })
    await win.getByRole('button', { name: `打开文档引用 1 ${names.pdf}` }).click()
    await expect(win.getByText('第 2 / 2 页', { exact: false })).toBeVisible()
    await expect(win.locator('.doc-line.marked').last()).toContainText(scanCode)
    await win.screenshot({ path: info.outputPath('02-document-citation.png') })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(660, 700))
    expect(await win.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await expect(win.locator('.doc-line.marked').last()).toBeInViewport()
    await win.screenshot({ path: info.outputPath('03-document-compact.png') })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(580, 480))
    await expect(input).toBeVisible()
    await expect(win.getByLabel('任务类型')).toBeVisible()
    expect(await win.locator('.task-box').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)

    await app.close()
    app = undefined
    app = await launch(profile)
    const reopened = await app.firstWindow()
    await reopened.getByRole('button', { name: `查看文档问答 ${text}` }).click()
    await expect(reopened.getByRole('list', { name: '本次使用的文件' }).getByRole('listitem')).toHaveCount(2)
    await expect(reopened.getByRole('heading', { name: '文档回答', exact: true })).toBeVisible()
    await reopened.getByRole('button', { name: `打开文档引用 2 ${names.md}` }).click()
    await expect(reopened.locator('.doc-line.marked')).toContainText(mdCode)
    expect(errors).toEqual([])
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('history loads older pages on scroll and workspace appearance survives restart', async ({}, info) => {
  const profile = await mkdtemp(join(tmpdir(), 'Research Agent appearance e2e '))
  const dbPath = join(profile, 'workspace.sqlite')
  new WorkspaceStore(dbPath).close()
  const seed = new DatabaseSync(dbPath)
  const insert = seed.prepare('INSERT INTO searches VALUES (?, ?, ?, 0, ?)')
  const label = (n: number) => `档案 ${n} 关联的两种规格和用于验证长标题可滚动与省略的完整历史名称`
  for (let n = 1; n <= 75; n += 1) insert.run(randomUUID(), label(n), new Date(Date.UTC(2025, 0, 1, 0, n)).toISOString(), '[]')
  seed.close()

  let app: ElectronApplication | undefined
  try {
    app = await launch(profile)
    const window = await app.firstWindow()
    const sidebar = window.getByRole('complementary', { name: '历史侧栏' })
    const entries = window.locator('.history-list > li')
    await expect(sidebar).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(entries).toHaveCount(30)
    await window.keyboard.press('Control+k')
    const lookup = window.getByRole('dialog', { name: '搜索历史' })
    await expect(lookup).toBeVisible()
    await window.mouse.click(25, 95)
    await expect(window.locator('.lookup-dialog')).toHaveCount(0)
    await window.keyboard.press('Control+k')
    const lookupInput = lookup.getByRole('searchbox', { name: '历史搜索词' })
    await expect(lookupInput).toBeFocused()
    await lookupInput.fill('用于验证长标题')
    await expect(lookup.locator('.lookup-result')).toHaveCount(30)
    await lookup.getByRole('button', { name: '显示更多' }).click()
    await expect(lookup.locator('.lookup-result')).toHaveCount(60)
    await lookupInput.fill('档案 1 关联')
    await expect(lookup.locator('.lookup-result')).toHaveCount(1)
    await window.screenshot({ path: info.outputPath('00-history-lookup.png') })
    await lookupInput.press('Enter')
    await expect(lookup).toBeHidden()
    await expect(window.locator('.prompt-turn')).toContainText(label(1))
    await expect(entries).toHaveCount(30)
    const longTitle = entries.first().locator('.history-entry > span')
    expect(await longTitle.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    const scroller = window.locator('.history-scroll')
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight })
    await expect(entries).toHaveCount(60)
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight })
    await expect(entries).toHaveCount(75)
    await expect(window.getByRole('button', { name: '加载更早记录' })).toBeHidden()
    await window.getByRole('button', { name: '重新查看搜索 ' + label(1) }).click()
    await window.getByRole('button', { name: '编辑原始输入' }).click()
    await expect(window.getByRole('textbox', { name: '搜索或提问' })).toHaveValue(label(1))
    await window.getByRole('button', { name: '设置', exact: true }).click()
    const dialog = window.getByRole('dialog', { name: '设置' })
    await expect(dialog.getByRole('radio', { name: '亮色', exact: true })).toBeChecked()
    await dialog.getByText('暗色', { exact: true }).click()
    await expect(dialog.getByRole('radio', { name: '暗色', exact: true })).toBeChecked()
    await expect(window.locator('html')).toHaveAttribute('data-appearance', 'dark')
    expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark')
    await window.screenshot({ path: info.outputPath('01-dark-settings.png') })
    await dialog.getByText('跟随设备', { exact: true }).click()
    await expect(dialog.getByRole('radio', { name: '跟随设备' })).toBeChecked()
    const system = await app.evaluate(({ nativeTheme }) => ({ source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors }))
    expect(system.source).toBe('system')
    await expect(window.locator('html')).toHaveAttribute('data-appearance', system.dark ? 'dark' : 'light')
    await app.evaluate(({ nativeTheme }, dark) => { nativeTheme.themeSource = dark ? 'light' : 'dark' }, system.dark)
    await expect(window.locator('html')).toHaveAttribute('data-appearance', system.dark ? 'light' : 'dark')
    await dialog.getByText('暗色', { exact: true }).click()
    await expect(dialog.getByRole('radio', { name: '暗色', exact: true })).toBeChecked()
    await dialog.getByRole('button', { name: '完成', exact: true }).click()
    await window.getByRole('button', { name: '收起侧栏' }).click()
    await expect(window.getByRole('heading', { name: '历史记录' })).toBeHidden()
    await expect(window.getByRole('button', { name: '展开侧栏' })).toBeVisible()
    await window.getByRole('button', { name: '新建任务' }).click()
    await window.screenshot({ path: info.outputPath('02-dark-rail.png') })
    await app.close()
    app = undefined

    app = await launch(profile)
    const reopened = await app.firstWindow()
    await expect(reopened.getByRole('button', { name: '展开侧栏' })).toBeVisible()
    await expect(reopened.locator('html')).toHaveAttribute('data-appearance', 'dark')
    await reopened.getByRole('button', { name: '展开侧栏' }).click()
    await expect(reopened.locator('.history-list > li')).toHaveCount(30)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(580, 480))
    await reopened.getByRole('button', { name: '显示历史侧栏' }).click()
    await expect(reopened.getByRole('button', { name: '关闭侧栏' })).toBeFocused()
    await reopened.keyboard.press('Escape')
    await expect(reopened.getByRole('button', { name: '显示历史侧栏' })).toBeFocused()
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})
