import type { Issue, SearchResult } from './contracts'

export const RESEARCH_LIMIT = 10_000

export function researchError(value: string, label = '研究问题'): string | undefined {
  if (!value.trim()) return `请输入${label}。`
  if ([...value].length > RESEARCH_LIMIT) return `${label}最多 10,000 个 Unicode 字符。`
}

export type ResearchStatus = 'running' | 'completed' | 'partial' | 'failed' | 'cancelled' | 'interrupted'

export interface Passage {
  id: string
  snapshotId: string
  startLine: number
  endLine: number
  text: string
}

export interface ResearchSource {
  id: string
  title: string
  url: string
  passages: Passage[]
}

export type ResearchStep = {
  kind: 'search' | 'supplement'
  query: string
  goal: string
  results?: SearchResult[]
  issue?: Issue
} | {
  kind: 'read'
  title: string
  url: string
  goal: string
  reused: boolean
  method?: 'search-content' | 'fetch'
  fetchAttempts?: number
  fetchIssue?: Issue
  issue?: Issue
} | {
  kind: 'plan'
  round: number
  issue?: Issue
} | {
  kind: 'write'
  round: number
}

export interface ResearchAnswer {
  findings: { text: string; citations: { id: string; quote?: string }[] }[]
  unresolved: string[]
}

export interface ResearchRecord {
  kind: 'research'
  id: string
  query: string
  threadId?: string
  createdAt: string
  finishedAt?: string
  status: ResearchStatus
  steps: ResearchStep[]
  sources: ResearchSource[]
  answer?: ResearchAnswer
  issue?: Issue
  usage: {
    searchAttempts: number
    searchSuccesses: number
    fetchAttempts: number
    fetchSuccesses: number
    flashAttempts: number
    reportedCalls: number
    inputTokens: number
    outputTokens: number
    cachedInputTokens: number
  }
}

export function researchEvidenceGap({ steps }: Pick<ResearchRecord, 'steps'>): string {
  const reads = steps.filter((step) => step.kind === 'read')
  if (reads.length) {
    return reads.every((step) => step.issue) ? '已尝试读取网页，正文均未获取。具体失败原因见研究过程。'
      : '已获取网页内容，本次未提取到可引用的正文段落。'
  }
  const searches = steps.filter((step): step is Extract<ResearchStep, { kind: 'search' | 'supplement' }> =>
    step.kind === 'search' || step.kind === 'supplement')
  if (searches.some((step) => step.results?.length)) return '已搜到候选网页，正文读取尚未发起。'
  if (searches.some((step) => step.results)) return '已执行搜索，未找到匹配的候选网页。'
  if (searches.length) return '已尝试搜索，服务未返回可用结果。具体失败原因见研究过程。'
  return '研究在规划阶段结束，搜索和正文读取均未发起。'
}

export function newResearch(id: string, query: string, createdAt: string): ResearchRecord {
  return {
    kind: 'research', id, query, createdAt, status: 'running', steps: [], sources: [],
    usage: { searchAttempts: 0, searchSuccesses: 0, fetchAttempts: 0, fetchSuccesses: 0,
      flashAttempts: 0, reportedCalls: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
  }
}
