import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { WorkspaceStore } from '../../src/database/store'
import type { ConversationKind, ConversationTurn } from '../../src/shared/contracts'
import type { DocumentAnswer } from '../../src/shared/documents'
import type { ResearchRecord } from '../../src/shared/research'
import { data, documentEvidence, researchEvidence, seedCredential, waitForWorkspace, researchTimeout } from './live-support'

const [executable, expectedVersion, output, flag] = process.argv.slice(2)
const launchOnly = flag === '--check-launch'
if (!executable || !expectedVersion || !output || (flag && !launchOnly) || (!launchOnly && process.env.RESEARCH_AGENT_LIVE !== '1')) {
  throw new Error('Pass the packaged EXE, expected version and output directory. Set RESEARCH_AGENT_LIVE=1 for the API checks, or append --check-launch.')
}
const exe = resolve(executable)
const root = resolve(output)
await mkdir(root, { recursive: true })
const profile = await mkdtemp(join(root, 'profile-'))
const source = 'https://www.sqlite.org/fts5.html'
const file = join(profile, '合成部署交接表.pdf')
const webQuestions = [
  `请查阅 ${source} 的 trigram tokenizer 小节。SQLite FTS5 的 trigram tokenizer 支持哪种字符串匹配？只回答这一点并引用原文。`,
  '那它呢？用全文查询搜两个 Unicode 字符能命中吗？只回答这一点并给原文引用。',
  '那它呢？默认区分大小写吗？只回答默认行为，并给原文引用。',
]
const docQuestions = [
  '交接表中有 ALDER 和 CEDAR 两个部署。请先报第二个部署的 Record code，给出引用。',
  '那它呢？由哪个小组负责复核？带上引用。',
  '那它呢？交接点是哪里？只报交接点并给出引用。',
]
const answerChecks = [
  /子串|substring/i,
  /不(?:会|能|可|匹配|命中)|无(?:法|匹配)|零[行条]|no (?:match|rows)/i,
  /不区分大小写|大小写不敏感|case.insensitive/i,
]
const webEvidenceChecks = [/substring matching/i, /fewer than 3 unicode characters|less than three unicode characters/i, /case.insensitive|case_sensitive/i]
const docChecks = [/C-9724/i, /Night Heron/i, /Dock 7B/i]
const report: { version?: string; executableSha256?: string; asarSha256?: string; checks: Record<string, unknown>; web: unknown[]; documents: unknown[] } = {
  checks: {}, web: [], documents: [],
}
let app: ElectronApplication | undefined
let problems = false

function syntheticPdf() {
  const pages = [
    ['ALDER deployment', 'Record code: A-1280', 'Audit team: Polar Finch', 'Handoff bay: Dock 4'],
    ['CEDAR deployment', 'Record code: C-9724', 'Audit team: Night Heron', 'Handoff bay: Dock 7B'],
  ]
  const draw = (lines: string[]) => {
    const commands = `BT /F1 24 Tf 58 345 Td ${lines.map((line, index) => `${index ? '0 -40 Td ' : ''}(${line}) Tj`).join(' ')} ET`
    return `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`
  }
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 720 440] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 720 440] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', ...pages.map(draw),
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  for (const [index, object] of objects.entries()) {
    offsets.push(body.length)
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  return Buffer.from(body + `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n` +
    offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`, 'ascii')
}

async function runCheck(name: string, task: () => Promise<void>) {
  try {
    await task()
    report.checks[name] = { passed: true }
    console.log(`[PASS] ${name}`)
  } catch (error) {
    problems = true
    const message = error instanceof Error ? error.message : String(error)
    report.checks[name] = { passed: false, message }
    console.error(`[FAIL] ${name} ${message}`)
  }
  await writeFile(join(root, 'live-results.json'), JSON.stringify(report, null, 2), 'utf8')
}

function sidebar(window: Page, kind: ConversationKind, title: string) {
  return window.getByRole('button', { name: `${kind === 'research' ? '查看研究' : '查看文档问答'} ${title}`, exact: true })
}

async function turns(window: Page, kind: ConversationKind, title: string) {
  const timeline = await window.evaluate(async ({ kind, title }) => {
    const history = await self.desktop.history(undefined, title)
    if (!history.ok) return history
    const row = history.data.entries.find((entry) => entry.kind === kind && 'query' in entry && entry.query === title)
    return row ? self.desktop.conversation(kind, row.id) : undefined
  }, { kind, title })
  return timeline ? data(timeline).turns : []
}

async function submit(window: Page, kind: ConversationKind, questions: string[], index: number) {
  const query = questions[index]
  const field = window.getByRole('textbox', { name: '搜索或提问' })
  await field.fill(query)
  await expect(window.getByLabel('任务类型')).toHaveText(kind === 'research' ? '自动·研究' : '自动·问文档')
  const started = performance.now()
  await field.press('Enter')
  let record: ConversationTurn | undefined
  await expect.poll(async () => {
    record = (await turns(window, kind, questions[0])).at(-1)
    return record?.query === query && (record.kind === 'document-answer' || record.status !== 'running')
  }, { timeout: kind === 'research' ? researchTimeout : 125_000, intervals: [350, 500, 750, 1000] }).toBe(true)
  const elapsedMs = Math.round(performance.now() - started)
  await expect(field).toBeEnabled({ timeout: 10_000 })
  await expect(sidebar(window, kind, questions[0])).toHaveCount(1)
  return { record: record!, elapsedMs }
}

async function web(window: Page, index: number) {
  const { record, elapsedMs } = await submit(window, 'research', webQuestions, index)
  assert.equal(record.kind, 'research')
  const turn = record as ResearchRecord
  const references = await researchEvidence(window, turn)
  const answer = turn.answer?.findings.map(({ text }) => text).join(' ') ?? ''
  const relevant = references.find(({ url, text }) => url?.startsWith(source) && webEvidenceChecks[index].test(text ?? ''))
  const snapshotId = turn.sources.flatMap(({ passages }) => passages).find(({ id }) => id === relevant?.id)?.snapshotId
  report.web.push({ turn: index + 1, question: turn.query, id: turn.id, thread: turn.threadId ?? turn.id,
    status: turn.status, elapsedMs, answer, unresolved: turn.answer?.unresolved, issue: turn.issue, references, snapshotId, usage: turn.usage })
  assert.match(answer, answerChecks[index])
  assert.ok(references.length && references.every(({ valid }) => valid) && relevant && snapshotId, 'Cited SQLite passage must support the answer')
  const order = [...new Set(turn.answer!.findings.flatMap(({ citations }) => citations.map(({ id }) => id)))]
  await window.getByRole('button', { name: new RegExp(`^打开引用 ${order.indexOf(relevant.id) + 1} `) }).click()
  await expect(window.locator('[data-citation-passage]').filter({ hasText: webEvidenceChecks[index] }).first()).toBeVisible()
  await window.screenshot({ path: join(root, `web-${index + 1}.png`) })
  await window.getByRole('button', { name: '关闭正文', exact: true }).click()
}

async function doc(window: Page, index: number) {
  const { record, elapsedMs } = await submit(window, 'document-answer', docQuestions, index)
  assert.equal(record.kind, 'document-answer')
  const turn = record as DocumentAnswer
  const references = await documentEvidence(window, turn)
  const answer = turn.findings.map(({ text }) => text).join(' ')
  const relevant = references.find(({ page, file: name, text }) => page === 2 && name === basename(file) && docChecks[index].test(text ?? ''))
  report.documents.push({ turn: index + 1, question: turn.query, id: turn.id, thread: turn.threadId ?? turn.id,
    elapsedMs, answer, unresolved: turn.unresolved, references, usage: turn.usage })
  assert.match(answer, docChecks[index])
  assert.doesNotMatch(answer, /A-1280|Polar Finch|Dock 4/i)
  assert.ok(references.length && references.every(({ valid }) => valid) && relevant, 'Cited PDF page must support the answer')
  const order = [...new Set(turn.findings.flatMap(({ citations }) => citations.map(({ id }) => id)))]
  await window.getByRole('tabpanel', { name: '问答结果' }).getByRole('button', { name: new RegExp(`^打开文档引用 ${order.indexOf(relevant.id) + 1} `) }).click()
  await expect(window.locator('.document-reader')).toContainText('第 2 / 2 页')
  await expect(window.locator('.doc-line.marked').filter({ hasText: docChecks[index] }).first()).toBeVisible()
  await window.screenshot({ path: join(root, `document-${index + 1}.png`) })
}

async function open(window: Page, kind: ConversationKind, questions: string[]) {
  await sidebar(window, kind, questions[0]).click()
  await expect(window.getByRole('button', { name: questions[0], exact: true })).toBeVisible()
  const prior = await turns(window, kind, questions[0])
  assert.deepEqual(prior.map(({ query }) => query), questions.slice(0, 2))
  if (kind === 'document-answer') await expect(window.getByRole('button', { name: `阅读附件 ${basename(file)}` })).toBeVisible()
  return prior
}

try {
  report.executableSha256 = createHash('sha256').update(await readFile(exe)).digest('hex').toUpperCase()
  report.asarSha256 = createHash('sha256').update(await readFile(join(dirname(exe), 'resources', 'app.asar'))).digest('hex').toUpperCase()
  if (!launchOnly) {
    new WorkspaceStore(join(profile, 'workspace.sqlite')).close()
    await seedCredential(profile)
    await writeFile(file, syntheticPdf())
  }
  app = await _electron.launch({ executablePath: exe, args: [`--user-data-dir=${profile}`] })
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), true)
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  report.version = await app.evaluate(({ app }) => app.getVersion())
  assert.equal(report.version, expectedVersion)
  const startWindow = await app.firstWindow()
  await waitForWorkspace(startWindow)
  if (launchOnly) {
    const initialized = data(await startWindow.evaluate(() => self.desktop.initialize()))
    assert.equal(initialized.keyConfigured, false)
    assert.deepEqual(initialized.history, [])
    report.checks['clean-launch'] = { passed: true }
  } else {
    await runCheck('web-before-restart', async () => {
      await web(startWindow, 0)
      await web(startWindow, 1)
    })
    await runCheck('document-before-restart', async () => {
      await startWindow.getByRole('button', { name: '新建任务', exact: true }).click({ timeout: 10_000 })
      // The native picker is pointed at a synthetic file. All network calls use the normal packaged transport.
      await app!.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }) }, file)
      await startWindow.getByRole('button', { name: '添加文件', exact: true }).click()
      await expect(startWindow.getByRole('button', { name: `阅读附件 ${basename(file)}` })).toBeVisible()
      await doc(startWindow, 0)
      await doc(startWindow, 1)
    })
    const oldPid = app.process().pid
    await app.close()
    app = await _electron.launch({ executablePath: exe, args: [`--user-data-dir=${profile}`] })
    assert.notEqual(app.process().pid, oldPid)
    const restarted = await app.firstWindow()
    await runCheck('web-after-restart', async () => {
      const previous = await open(restarted, 'research', webQuestions)
      const older = restarted.locator('.previous-turn').filter({ hasText: webQuestions[0] })
      await older.getByRole('button', { name: webQuestions[0], exact: true }).click()
      await older.getByRole('button', { name: /^打开引用 / }).first().click()
      await expect(restarted.locator('[data-citation-passage]').filter({ hasText: webEvidenceChecks[0] }).first()).toBeVisible()
      await restarted.getByRole('button', { name: '关闭正文', exact: true }).click()
      await older.getByRole('button', { name: webQuestions[0], exact: true }).click()
      await web(restarted, 2)
      const current = await turns(restarted, 'research', webQuestions[0])
      assert.equal(current.at(-1)?.threadId, previous[0].id)
    })
    await runCheck('document-after-restart', async () => {
      const previous = await open(restarted, 'document-answer', docQuestions)
      const older = restarted.locator('.previous-turn').filter({ hasText: docQuestions[0] })
      await older.getByRole('button', { name: docQuestions[0], exact: true }).click()
      await older.getByRole('button', { name: /^打开文档引用 / }).first().click()
      await expect(restarted.locator('.doc-line.marked').filter({ hasText: docChecks[0] }).first()).toBeVisible()
      await older.getByRole('button', { name: docQuestions[0], exact: true }).click()
      await doc(restarted, 2)
      const current = await turns(restarted, 'document-answer', docQuestions[0])
      assert.equal(current.at(-1)?.threadId, previous[0].id)
    })
  }
} finally {
  await app?.close()
  await writeFile(join(root, 'live-results.json'), JSON.stringify(report, null, 2), 'utf8')
  assert.equal(dirname(resolve(profile)), root)
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
if (problems) process.exitCode = 1
