import { safeStorage } from 'electron'
import { ResearchRun, type ResearchContext } from '../agent/research-run'
import { contextTurnLimit } from '../agent/conversation-context'
import type { WorkspaceStore } from '../database/store'
import { AppError } from '../providers/deepseek/client'
import type { DeepSeekFlash } from '../providers/deepseek/flash'
import type { DeepSeekOcr } from '../providers/deepseek/ocr'
import { retryWebRead, temporaryWebIssue, type DeepSeekWeb } from '../providers/deepseek/web'
import { HISTORY_TERM_LIMIT, queryError, webUrl, type AnswerPreview, type ConversationKind, type HistoryCursor, type Operation } from '../shared/contracts'
import { researchError } from '../shared/research'
import { DocumentWorkspace } from './document-workspace'
import { isPdfLink, readPublicPdf } from './public-pdf'

function invalid(message: string): never {
  throw new AppError({ code: 'input', message })
}

export class Workspace {
  private readonly active = new Map<Operation, AbortController>()
  private shuttingDown = false
  readonly documents: DocumentWorkspace

  constructor(private readonly store: WorkspaceStore, private readonly provider: DeepSeekWeb, private readonly flash: DeepSeekFlash,
    directory: string, ocr: DeepSeekOcr, private readonly publishPreview: (preview: AnswerPreview) => void) {
    this.documents = new DocumentWorkspace(store.documents, directory, flash, ocr,
      (job, action) => this.run(job, action), () => this.shuttingDown)
  }

  initialize() {
    const { entries, hasMore } = this.store.historyPage()
    return { keyConfigured: Boolean(this.store.encryptedKey()), history: entries, historyHasMore: hasMore, theme: this.store.theme() }
  }

  history(before: unknown, term: unknown) {
    if (before !== undefined && (!before || typeof before !== 'object' || !('kind' in before) || !('id' in before) || !('createdAt' in before) ||
      typeof before.id !== 'string' || !/^[\da-f-]{36}$/i.test(before.id) ||
      typeof before.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(before.createdAt) ||
      !['search', 'page', 'research', 'document-answer'].some((kind) => kind === before.kind))) invalid('历史记录页码无效。')
    if (term !== undefined && (typeof term !== 'string' || term.length > HISTORY_TERM_LIMIT)) invalid('历史搜索词过长。')
    return this.store.historyPage(before as HistoryCursor | undefined, term?.trim())
  }

  async saveKey(value: unknown) {
    if (typeof value !== 'string' || !/^\S{1,512}$/u.test(value.trim())) invalid('请输入有效的 API Key。')
    if (!(await safeStorage.isAsyncEncryptionAvailable())) {
      throw new AppError({ code: 'local', message: 'Windows 凭据加密当前不可用。' })
    }
    this.store.saveEncryptedKey(await safeStorage.encryptStringAsync(value.trim()))
    return true
  }

  openHistory(entry: unknown) {
    if (!entry || typeof entry !== 'object' || !('kind' in entry) || !('id' in entry) ||
      typeof entry.id !== 'string' || (entry.kind !== 'search' && entry.kind !== 'page' && entry.kind !== 'research' && entry.kind !== 'document-answer')) invalid('历史记录参数无效。')
    if (entry.kind === 'document-answer') return this.documents.answer(entry.id)
    const record = entry.kind === 'research' ? this.store.research(entry.id)
      : entry.kind === 'search' ? this.store.search(entry.id) : this.store.snapshot(entry.id)
    if (!record) throw new AppError({ code: 'unavailable', message: '这条历史记录已不可用。' })
    return record
  }

  conversation(kind: unknown, id: unknown, before: unknown) {
    if (kind !== 'research' && kind !== 'document-answer') invalid('对话类型无效。')
    const root = this.conversationRoot(kind, id)
    if (!root) invalid('请选择要打开的对话。')
    if (before !== undefined && (typeof before !== 'string' || this.store.conversations.root(kind, before) !== root)) {
      invalid('对话记录页码无效。')
    }
    return this.store.conversations.page(kind, root, before)
  }

  private conversationRoot(kind: ConversationKind, id: unknown) {
    if (id === undefined) return
    if (typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id)) invalid('对话编号无效。')
    const root = this.store.conversations.root(kind, id)
    if (!root) throw new AppError({ code: 'unavailable', message: '这段对话已不可用。' })
    return root
  }

  private researchContext(thread: string): ResearchContext {
    const previous = this.store.conversations.page('research', thread, undefined, contextTurnLimit).turns
    const sources = new Map<string, ResearchContext['sources'][number]>()
    for (const turn of previous.slice().reverse()) {
      const cited = new Set(turn.answer?.findings.flatMap(({ citations }) => citations.map(({ id }) => id)))
      for (const source of turn.sources) {
        if (sources.has(source.url) || sources.size >= 6 || !source.passages.length) continue
        const ordered = source.passages.slice().sort((a, b) => Number(cited.has(b.id)) - Number(cited.has(a.id)))
        const snapshot = this.store.researchSnapshot(turn.id, ordered[0].snapshotId)
        if (!snapshot) continue
        sources.set(source.url, { snapshot, passages: ordered.filter(({ snapshotId }) => snapshotId === snapshot.id).slice(0, 4) })
      }
    }
    return { previous, sources: [...sources.values()] }
  }

  async startResearch(value: unknown, conversationId?: unknown) {
    if (typeof value !== 'string') invalid('研究问题必须为文本。')
    const error = researchError(value)
    if (error) invalid(error)

    const controller = this.begin('research')
    try {
      const key = await this.decryptedKey()
      const thread = this.conversationRoot('research', conversationId)
      const context = thread ? this.researchContext(thread) : undefined
      const record = this.store.createResearch(value, thread)
      const runner = new ResearchRun(record, key, controller.signal, this.provider, this.flash, {
        checkpoint: (current) => { if (!this.shuttingDown) this.store.saveResearch(current) },
        snapshot: (url, title, content) => this.store.saveSnapshot(url, title, content, record.id),
        preview: (findings) => this.publishPreview({ kind: 'research', id: record.id, findings }),
      }, context)
      const initial = structuredClone(record)
      const history = this.store.history()
      void runner.run().catch(() => {
        if (!this.shuttingDown) console.error('Research task checkpoint failed.')
      }).finally(() => this.active.delete('research'))
      return { record: initial, history }
    } catch (error) {
      this.active.delete('research')
      throw error
    }
  }

  getResearch(id: unknown) {
    if (typeof id !== 'string') invalid('研究记录参数无效。')
    const record = this.store.research(id)
    if (!record) throw new AppError({ code: 'unavailable', message: '这条研究记录已不可用。' })
    return record
  }

  async askDocument(question: unknown, scope: unknown, previewId: unknown, conversationId?: unknown) {
    if (previewId !== undefined && (typeof previewId !== 'string' || !/^[\da-f-]{36}$/i.test(previewId))) {
      invalid('文档问答请求编号无效。')
    }
    const thread = this.conversationRoot('document-answer', conversationId)
    const previous = thread ? this.store.conversations.page('document-answer', thread, undefined, contextTurnLimit).turns : []
    return this.documents.ask(question, scope, previewId ? (findings) => {
      this.publishPreview({ kind: 'document-ask', id: previewId, findings })
    } : undefined, thread ? { thread, previous } : undefined)
  }

  openCitation(researchId: unknown, passageId: unknown) {
    if (typeof passageId !== 'string') invalid('引用参数无效。')
    const record = this.getResearch(researchId)
    for (const source of record.sources) {
      const passage = source.passages.find((item) => item.id === passageId)
      if (!passage) continue
      const snapshot = this.store.researchSnapshot(record.id, passage.snapshotId)
      if (snapshot) return { snapshot, startLine: passage.startLine, endLine: passage.endLine, text: passage.text }
      break
    }
    throw new AppError({ code: 'unavailable', message: '引用对应的原文快照已不可用。' })
  }

  async search(value: unknown) {
    if (typeof value !== 'string') invalid('搜索词必须为文本。')
    const error = queryError(value)
    if (error) invalid(error)

    return this.run('search', async (key, signal) => {
      const results = await retryWebRead(signal, (timeout) => this.provider.search(value, key, signal, 20, undefined, timeout))
      this.assertRunning(signal)
      const record = this.store.saveSearch(value, results)
      return { record, history: this.store.history() }
    })
  }

  async read(value: unknown, refresh: unknown) {
    const url = parseLink(value)
    if (typeof refresh !== 'boolean') invalid('阅读请求参数无效。')
    const cached = refresh ? undefined : this.store.latestSnapshot(url)
    if (cached) return { record: cached, history: this.store.history(), cached: true }

    return this.run('read', async (key, signal) => {
      const page = await (isPdfLink(url)
        ? this.provider.read(url, key, signal, 25_000).catch((error: unknown) => {
          if (error instanceof AppError && (error.issue.code === 'unavailable' || temporaryWebIssue(error.issue))) {
            return readPublicPdf(url, signal)
          }
          throw error
        })
        : retryWebRead(signal, (timeout) => this.provider.read(url, key, signal, timeout)))
      this.assertRunning(signal)
      const record = this.store.saveSnapshot(url, page.title, page.content)
      return { record, history: this.store.history(), cached: false }
    })
  }

  cancel(operation: unknown) {
    if (operation !== 'search' && operation !== 'read' && operation !== 'research' && operation !== 'ocr' && operation !== 'document-ask') invalid('任务类型无效。')
    const controller = this.active.get(operation)
    controller?.abort()
    return Boolean(controller)
  }

  shutdown() {
    this.shuttingDown = true
    for (const controller of this.active.values()) controller.abort()
  }

  private begin(operation: Operation) {
    if (this.active.has(operation)) throw new AppError({ code: 'busy', message: '同类请求正在执行。' })
    const controller = new AbortController()
    this.active.set(operation, controller)
    return controller
  }

  private async decryptedKey() {
    const encrypted = this.store.encryptedKey()
    if (!encrypted) throw new AppError({ code: 'setup', message: '请先配置 DeepSeek API Key。' })
    try {
      const decrypted = await safeStorage.decryptStringAsync(Buffer.from(encrypted))
      if (decrypted.shouldReEncrypt) {
        const updated = await safeStorage.encryptStringAsync(decrypted.result)
        if (!this.shuttingDown) this.store.rotateEncryptedKey(encrypted, updated)
      }
      return decrypted.result
    } catch {
      throw new AppError({ code: 'authentication', message: 'Windows 未能解密已保存的 API Key，请重新配置。' })
    }
  }

  private async run<T>(operation: Exclude<Operation, 'research'>, action: (key: string, signal: AbortSignal) => Promise<T>) {
    const controller = this.begin(operation)
    try {
      const key = await this.decryptedKey()
      this.assertRunning(controller.signal)
      return await action(key, controller.signal)
    } finally {
      this.active.delete(operation)
    }
  }

  private assertRunning(signal: AbortSignal) {
    if (signal.aborted) throw new AppError({ code: 'cancelled', message: '已停止请求。' })
  }
}

export function parseLink(value: unknown): string {
  const url = typeof value === 'string' ? webUrl(value) : undefined
  if (!url) invalid('请输入有效的 HTTP 或 HTTPS 网页链接。')
  return url.href
}
