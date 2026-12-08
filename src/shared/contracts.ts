import type { ResearchRecord, ResearchStatus } from './research'
import type { DocumentAnswer, DocumentApi } from './documents'

export const QUERY_LIMIT = 128

export const channels = {
  initialize: 'workspace:initialize',
  openHistory: 'workspace:open-history',
  conversation: 'workspace:conversation',
  history: 'workspace:history',
  saveKey: 'settings:save-deepseek-key',
  setTheme: 'settings:set-theme',
  appearanceChanged: 'settings:appearance-changed',
  answerPreview: 'workspace:answer-preview',
  search: 'web:search',
  read: 'web:read',
  startResearch: 'research:start',
  getResearch: 'research:get',
  openCitation: 'research:open-citation',
  cancel: 'web:cancel',
  openExternal: 'web:open-external',
} as const

export function queryError(query: string): string | undefined {
  if (!query.trim()) return '请输入搜索词。'
  if ([...query].length > QUERY_LIMIT) return '搜索词最多 128 个 Unicode 字符，请缩短后提交。'
}

export function webUrl(value: string, base?: string): URL | undefined {
  if (value.length > 8192) return undefined
  const url = URL.parse(value, base)
  if (url && (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hostname && !url.username && !url.password && url.href.length <= 8192) return url
}

export type Issue = {
  code: 'input' | 'setup' | 'authentication' | 'balance' | 'restricted' | 'unavailable' |
    'rate-limit' | 'timeout' | 'network' | 'provider' | 'cancelled' | 'busy' | 'local'
  message: string
  status?: number
}

export type Result<T> = { ok: true; data: T } | { ok: false; issue: Issue }
export type Operation = 'search' | 'read' | 'research' | 'ocr' | 'document-ask'
export type AnswerPreview = { kind: 'research' | 'document-ask'; id: string; findings: string[] }

export interface SearchResult {
  url: string
  title: string
  snippet: string
  summary: string
  content: string
  site_name: string | null
  site_icon: string | null
  date: string | null
  rerank_score: number
  authority: number
}

export interface SearchRecord {
  kind: 'search'
  id: string
  query: string
  createdAt: string
  results: SearchResult[]
}

export interface Snapshot {
  kind: 'page'
  id: string
  url: string
  title: string
  markdown: string
  createdAt: string
}

export type ConversationKind = 'research' | 'document-answer'
export type ConversationTurn<K extends ConversationKind = ConversationKind> = Extract<ResearchRecord | DocumentAnswer, { kind: K }>
export type ConversationPage<K extends ConversationKind = ConversationKind> = { turns: ConversationTurn<K>[]; hasMore: boolean }

export type HistoryEntry = (Pick<SearchRecord, 'kind' | 'id' | 'query' | 'createdAt'> & { count: number } |
  Pick<Snapshot, 'kind' | 'id' | 'url' | 'title' | 'createdAt'> |
  { kind: 'research'; id: string; query: string; createdAt: string; status: ResearchStatus } |
  Pick<DocumentAnswer, 'kind' | 'id' | 'query' | 'createdAt'>) & { threadId?: string }

export type HistoryCursor = Pick<HistoryEntry, 'kind' | 'id' | 'createdAt'>
export type HistoryPage = { entries: HistoryEntry[]; hasMore: boolean }
export const HISTORY_TERM_LIMIT = 200
export const themeModes = ['light', 'dark', 'system'] as const
export type ThemeMode = typeof themeModes[number]

export function isThemeMode(value: unknown): value is ThemeMode {
  return themeModes.some((theme) => theme === value)
}

export interface DesktopApi {
  documents: DocumentApi
  initialize(): Promise<Result<{ keyConfigured: boolean; history: HistoryEntry[]; historyHasMore: boolean; theme: ThemeMode; dark: boolean }>>
  history(before?: HistoryCursor, term?: string): Promise<Result<HistoryPage>>
  saveKey(key: string): Promise<Result<boolean>>
  setTheme(theme: ThemeMode): Promise<Result<{ theme: ThemeMode; dark: boolean }>>
  onAppearanceChanged(listener: (dark: boolean) => void): () => void
  onAnswerPreview(listener: (preview: AnswerPreview) => void): () => void
  openHistory(entry: Pick<HistoryEntry, 'kind' | 'id'>): Promise<Result<SearchRecord | Snapshot | ResearchRecord | DocumentAnswer>>
  conversation(kind: ConversationKind, id: string, before?: string): Promise<Result<ConversationPage>>
  search(query: string): Promise<Result<{ record: SearchRecord; history: HistoryEntry[] }>>
  read(url: string, refresh: boolean): Promise<Result<{ record: Snapshot; history: HistoryEntry[]; cached: boolean }>>
  startResearch(query: string, thread?: string): Promise<Result<{ record: ResearchRecord; history: HistoryEntry[] }>>
  getResearch(id: string): Promise<Result<ResearchRecord>>
  openCitation(id: string, passageId: string): Promise<Result<{ snapshot: Snapshot; startLine: number; endLine: number; text: string }>>
  cancel(operation: Operation): Promise<Result<boolean>>
  openExternal(url: string): Promise<Result<boolean>>
}
