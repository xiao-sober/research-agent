import { z } from 'zod'
import { AppError, DeepSeekClient, type FetchTransport } from './client'

const purpose = 'rich_layout_recognition'
const reply = z.union([
  z.object({ object: z.literal('ocr.result'), id: z.string(), purpose: z.literal(purpose), page_count: z.literal(1),
    pages: z.tuple([z.object({ index: z.literal(0), text: z.string(), finish_reason: z.enum(['stop', 'length']) })]),
    usage: z.object({ input_tokens: z.number().int(), output_tokens: z.number().int(), total_tokens: z.number().int() }) }),
  z.object({ error: z.object({ type: z.string().optional(), code: z.string().nullable().optional(), message: z.string() }) }),
])

export class OcrServiceError extends AppError {}

export class DeepSeekOcr {
  private readonly client: DeepSeekClient

  constructor(transport: FetchTransport, private readonly timeoutMs = 210_000) {
    this.client = new DeepSeekClient(transport)
  }

  async recognize(bytes: Uint8Array, mime: string, filename: string, key: string, signal: AbortSignal) {
    const body = new FormData()
    body.set('file', new Blob([Uint8Array.from(bytes)], { type: mime }), filename)
    body.set('purpose', purpose)
    const output = await this.client.request('/v1/tools/ocr', body, key, signal, this.timeoutMs, reply)
    if ('error' in output) {
      const timedOut = /timeout|timed? out|finish in time/i.test(`${output.error.code ?? ''} ${output.error.message}`)
      throw new OcrServiceError(timedOut ? { code: 'timeout', message: 'DeepSeek 返回 OCR 超时，未取得本页结果。' }
        : { code: 'provider', message: 'DeepSeek 返回 OCR 失败，未取得本页结果。' })
    }
    return output
  }
}
