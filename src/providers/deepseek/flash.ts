import { createParser } from 'eventsource-parser'
import { Allow, parse as parsePartial } from 'partial-json'
import { z } from 'zod'
import { AppError, DeepSeekClient, type FetchTransport } from './client'

const assistant = z.object({
  role: z.literal('assistant'),
  content: z.string().nullable(),
  reasoning_content: z.string().nullable().optional(),
  tool_calls: z.array(z.object({ id: z.string(), type: z.literal('function'),
    function: z.object({ name: z.string(), arguments: z.string() }) })).optional(),
})

const usage = z.object({ prompt_tokens: z.number().int().nonnegative(), completion_tokens: z.number().int().nonnegative(),
  prompt_cache_hit_tokens: z.number().int().nonnegative().optional() }).nullish()

const completion = z.object({
  choices: z.tuple([z.object({ message: assistant, finish_reason: z.string() })]),
  usage,
})
const frame = z.object({
  choices: z.array(z.object({ index: z.literal(0),
    delta: z.object({ content: z.string().nullish(), reasoning_content: z.string().nullish() }).optional(),
    finish_reason: z.string().nullish() })).max(1),
  usage,
  error: z.unknown().optional(),
})

export type Assistant = z.infer<typeof assistant>
export type FlashResponse = z.infer<typeof completion>
export type Message = { role: 'system' | 'user'; content: string } | Assistant |
  { role: 'tool'; content: string; tool_call_id: string }

export interface ToolDefinition {
  type: 'function'
  function: { name: string; description: string; parameters: object }
}

type PublishPreview = (findings: string[]) => void
export const flashTiming = { planMs: 45_000, writeIdleMs: 45_000, writeTotalMs: 120_000 }

function previewOf(content: string): string[] {
  // Project only user-facing fields from the unfinished JSON. The persisted answer is validated separately.
  let partial: { findings?: { text?: unknown }[] }
  try { partial = parsePartial(content, Allow.STR | Allow.OBJ | Allow.ARR) }
  catch { return [] }
  if (!Array.isArray(partial?.findings)) return []
  return partial.findings.slice(0, 16).flatMap((finding) =>
    typeof finding?.text === 'string' && finding.text.trim() ? [finding.text.slice(0, 1800)] : [])
}

async function readCompletion(body: ReadableStream<Uint8Array>, progress: () => void, signal: AbortSignal,
  publish?: PublishPreview): Promise<FlashResponse> {
  const reader = body.getReader()
  const abandon = () => { void reader.cancel(signal.reason).catch(() => undefined) }
  signal.addEventListener('abort', abandon, { once: true })
  const decoder = new TextDecoder()
  const events: string[] = []
  const parser = createParser({ maxBufferSize: 256 * 1024, onEvent: ({ data }) => { events.push(data) } })
  let content = ''
  let finish: string | undefined
  let tokens: FlashResponse['usage']
  let lastPreview: string[] = []
  let lastUpdate = -Infinity
  try {
    signal.throwIfAborted()
    receive: for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      parser.feed(decoder.decode(value, { stream: true }))
      for (const data of events.splice(0)) {
        if (data === '[DONE]') {
          if (finish) return { choices: [{ message: { role: 'assistant', content }, finish_reason: finish }], usage: tokens }
          break receive
        }
        let json: unknown
        try { json = JSON.parse(data) } catch { break receive }
        const result = frame.safeParse(json)
        if (!result.success || result.data.error) break receive

        tokens = result.data.usage ?? tokens
        const choice = result.data.choices[0]
        if (!choice) continue
        if (choice.delta?.content || choice.delta?.reasoning_content || choice.finish_reason) progress()
        finish = choice.finish_reason ?? finish
        if (!choice.delta?.content) continue
        content += choice.delta.content
        const now = performance.now()
        if (publish && now - lastUpdate >= 40) {
          const findings = previewOf(content)
          if (findings.length && (findings.length !== lastPreview.length || findings.some((text, index) => text !== lastPreview[index]))) {
            lastPreview = findings
            lastUpdate = now
            publish(findings)
          }
        }
      }
    }
  } finally {
    signal.removeEventListener('abort', abandon)
    void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  throw new AppError({ code: 'provider', message: 'Flash 回答流提前结束，未收到完整结果。请重试。' })
}

export class DeepSeekFlash {
  private readonly client: DeepSeekClient
  private readonly timing: typeof flashTiming

  constructor(transport: FetchTransport, timing: Partial<typeof flashTiming> = {}) {
    this.client = new DeepSeekClient(transport)
    this.timing = { ...flashTiming, ...timing }
  }

  plan(messages: Message[], tools: readonly ToolDefinition[], key: string, signal: AbortSignal, availableMs = this.timing.planMs) {
    return this.client.request('/chat/completions', { model: 'deepseek-flash', stream: false,
      messages, tools, tool_choice: 'auto', max_tokens: 3800, thinking: { type: 'enabled' }, reasoning_effort: 'low' },
    key, signal, Math.min(availableMs, this.timing.planMs), completion)
  }

  write(messages: Message[], key: string, signal: AbortSignal, mode: 'document' | 'research' = 'document', publish?: PublishPreview, focusCount = 0) {
    const reasoning = mode === 'research' ? { thinking: { type: 'enabled' }, reasoning_effort: 'low' } : { thinking: { type: 'disabled' } }
    const additional = Math.min(2400, Math.max(0, focusCount - 1) * 500)
    const maxTokens = (mode === 'research' ? 4800 : 2600) + additional
    return this.client.stream({ model: 'deepseek-flash', messages, ...reasoning, max_tokens: maxTokens, stream: true,
      stream_options: { include_usage: true }, response_format: { type: 'json_object' } },
    key, signal, { idleMs: this.timing.writeIdleMs, totalMs: this.timing.writeTotalMs },
    (stream, progress, requestSignal) => readCompletion(stream, progress, requestSignal, publish))
  }
}
