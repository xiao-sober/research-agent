import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { Issue, SearchResult } from '../../shared/contracts'
import { AppError, DeepSeekClient, type FetchTransport } from './client'

export { AppError } from './client'

const searchSchema = z.object({
  results: z.array(z.object({
    url: z.string(), title: z.string(), snippet: z.string(), summary: z.string(), content: z.string(),
    site_name: z.string().nullable(), site_icon: z.string().nullable(), date: z.string().nullable(),
    rerank_score: z.number(), authority: z.number(),
  })),
})
const fetchSchema = z.object({ title: z.string(), content: z.string() })

type SearchOptions = { originalQuestion?: string; needContent?: boolean }

export function temporaryWebIssue(issue: Issue) {
  return issue.code === 'timeout' || issue.code === 'network' || issue.code === 'rate-limit' ||
    (issue.code === 'provider' && issue.status !== undefined && issue.status >= 500)
}

export async function retryWebRead<T>(signal: AbortSignal, read: (timeoutMs: number) => Promise<T>): Promise<T> {
  const end = performance.now() + 65_000
  try { return await read(40_000) } catch (error) {
    if (!(error instanceof AppError) || !temporaryWebIssue(error.issue)) throw error
    const wait = error.retryAfterMs ?? 750 + Math.floor(Math.random() * 250)
    if (end - performance.now() <= wait + 5_000) throw error
    try { await delay(wait, undefined, { signal }) }
    catch (failure) {
      if (signal.aborted) throw new AppError({ code: 'cancelled', message: '已停止请求。' })
      throw failure
    }
    const remaining = Math.ceil(end - performance.now())
    if (remaining <= 0) throw error
    return read(Math.min(40_000, remaining))
  }
}

export class DeepSeekWeb {
  private readonly client: DeepSeekClient

  constructor(transport: FetchTransport, private readonly timeoutMs = 30_000) {
    this.client = new DeepSeekClient(transport)
  }

  async search(query: string, key: string, signal: AbortSignal, count = 20, options: SearchOptions = {},
    timeoutMs = this.timeoutMs): Promise<SearchResult[]> {
    const output = await this.client.request('/v1/tools/search', {
      query, count, need_content: options.needContent ?? false,
      ...(options.originalQuestion ? { ori_question: options.originalQuestion } : {}),
    }, key, signal, timeoutMs, searchSchema)
    return output.results
  }

  async read(url: string, key: string, signal: AbortSignal, timeoutMs = this.timeoutMs): Promise<{ title: string; content: string }> {
    const output = await this.client.request('/v1/tools/fetch', { url }, key, signal, timeoutMs, fetchSchema)
    if (!output.content.trim()) throw new AppError({ code: 'unavailable', message: 'DeepSeek 未取得可用的网页正文。' })
    return output
  }
}
