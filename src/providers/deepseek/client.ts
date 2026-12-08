import type { z } from 'zod'
import type { Issue } from '../../shared/contracts'

export class AppError extends Error {
  constructor(readonly issue: Issue, readonly retryAfterMs?: number) {
    super(issue.message)
    this.name = 'AppError'
  }
}

function httpIssue(status: number, read: boolean): Issue {
  switch (status) {
    case 400: return { code: 'input', status, message: 'DeepSeek 拒绝了请求参数，请检查输入。' }
    case 401: return { code: 'authentication', status, message: 'API Key 无效或已失效，请在设置中更新。' }
    case 402: return { code: 'balance', status, message: 'DeepSeek 账号余额不足。' }
    case 403: return { code: 'restricted', status, message: read ? 'DeepSeek 限制读取这个网页。' : 'DeepSeek 拒绝了此请求。' }
    case 404:
      if (read) return { code: 'unavailable', status, message: 'DeepSeek 未取得可用的网页正文。' }
      break
    case 408:
    case 504: return { code: 'timeout', status, message: 'DeepSeek 请求超时，请重试。' }
    case 413: return { code: 'input', status, message: 'DeepSeek 拒绝了过大的请求。' }
    case 429: return { code: 'rate-limit', status, message: 'DeepSeek 请求达到频率限制，请稍后重试。' }
  }
  return { code: 'provider', status, message: 'DeepSeek 暂时未能完成请求。' }
}

function retryDelay(header: string | null): number | undefined {
  if (header === null) return undefined
  if (/^\d+$/.test(header)) return Number(header) * 1000
  const date = Date.parse(header)
  if (Number.isFinite(date)) return Math.max(0, date - Date.now())
}

export type FetchTransport = (url: string, init: RequestInit) => Promise<Response>
type Endpoint = '/v1/tools/search' | '/v1/tools/fetch' | '/v1/tools/ocr' | '/chat/completions'
type StreamTiming = { idleMs: number; totalMs: number }
type ResponseOptions = { accept: string; idle: AbortSignal; deadlineMessage: string }

export class DeepSeekClient {
  constructor(private readonly transport: FetchTransport) {}

  async request<T>(endpoint: Endpoint, body: object, key: string, signal: AbortSignal, timeoutMs: number,
    schema: z.ZodType<T>): Promise<T> {
    return this.receive(endpoint, body, key, signal, timeoutMs, async (response) => {
      const json = await response.text()
      let data: unknown
      try {
        data = JSON.parse(json)
      } catch {
        throw new AppError({ code: 'provider', message: 'DeepSeek 返回了无法读取的数据。' })
      }
      const parsed = schema.safeParse(data)
      if (!parsed.success) throw new AppError({ code: 'provider', message: 'DeepSeek 返回的数据格式与接口约定不符。' })
      return parsed.data
    })
  }

  async stream<T>(body: object, key: string, signal: AbortSignal, timing: StreamTiming,
    consume: (body: ReadableStream<Uint8Array>, progress: () => void, requestSignal: AbortSignal) => Promise<T>) {
    const idle = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const progress = () => {
      clearTimeout(timer)
      timer = setTimeout(() => idle.abort(), timing.idleMs).unref()
    }
    progress()
    try {
      return await this.receive('/chat/completions', body, key, signal, timing.totalMs, async (response, requestSignal) => {
        if (!response.body || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/event-stream') {
          void response.body?.cancel().catch(() => undefined)
          throw new AppError({ code: 'provider', message: 'DeepSeek 未返回可读取的流式响应。' })
        }
        return consume(response.body, progress, requestSignal)
      }, { accept: 'text/event-stream', idle: idle.signal, deadlineMessage: 'Flash 回答达到单次生成总时限。' })
    } finally {
      clearTimeout(timer)
    }
  }

  private async receive<T>(endpoint: Endpoint, body: object, key: string, signal: AbortSignal, timeoutMs: number,
    consume: (response: Response, requestSignal: AbortSignal) => Promise<T>, options?: ResponseOptions): Promise<T> {
    const deadline = AbortSignal.timeout(timeoutMs)
    const requestSignal = AbortSignal.any(options ? [signal, deadline, options.idle] : [signal, deadline])
    const multipart = body instanceof FormData
    try {
      requestSignal.throwIfAborted()
      const response = await this.transport(`https://api.deepseek.com${endpoint}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, ...(multipart ? {} : { 'Content-Type': 'application/json' }),
          ...(options ? { Accept: options.accept } : {}) },
        body: multipart ? body : JSON.stringify(body),
        redirect: 'error',
        signal: requestSignal,
      })
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined)
        throw new AppError(httpIssue(response.status, endpoint === '/v1/tools/fetch'), retryDelay(response.headers.get('retry-after')))
      }
      const result = await consume(response, requestSignal)
      requestSignal.throwIfAborted()
      return result
    } catch (error) {
      if (signal.aborted) throw new AppError({ code: 'cancelled', message: '已停止请求。' })
      if (deadline.aborted) throw new AppError({ code: 'timeout', message: options?.deadlineMessage ?? '等待 DeepSeek 响应超时，请重试。' })
      if (options?.idle.aborted) throw new AppError({ code: 'timeout', message: '等待 Flash 回答超时，长时间没有收到生成进展。' })
      if (error instanceof AppError) throw error
      throw new AppError({ code: 'network', message: '连接 DeepSeek 失败，请检查网络后重试。' })
    }
  }
}
