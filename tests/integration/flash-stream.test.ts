import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AppError } from '../../src/providers/deepseek/client'
import { DeepSeekFlash } from '../../src/providers/deepseek/flash'
import { flashEvents } from '../fixtures/flash-stream'

const headers = { 'content-type': 'text/event-stream; charset=utf-8' }
const content = JSON.stringify({ findings: [{ text: '第一段正文含有引号 "测试" 和换行。\n第二行。', citations: [{ id: 'D1' }] }], unresolved: [] })
const events = flashEvents({
  choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 28, completion_tokens: 37 },
}, content.indexOf('换行'))

test('Flash streams only visible answer text before completion across fragmented UTF-8 and CRLF frames', { timeout: 4000 }, async () => {
  const received: string[][] = []
  let controller!: ReadableStreamDefaultController<Uint8Array>
  let signalPreview!: () => void
  const ready = new Promise<void>((resolve) => { signalPreview = resolve })
  const source = new ReadableStream<Uint8Array>({ start: (stream) => { controller = stream } })
  const flash = new DeepSeekFlash(async () => new Response(source, { headers }))
  let completed = false
  const result = flash.write([], 'fixture', new AbortController().signal, 'document', (findings) => {
    received.push(findings)
    signalPreview()
  }).then((answer) => { completed = true; return answer })
  const encoder = new TextEncoder()
  for (const byte of encoder.encode(events.start)) controller.enqueue(Uint8Array.of(byte))
  await ready
  assert.equal(completed, false)
  assert.deepEqual(received[0], ['第一段正文含有引号 "测试" 和'])
  controller.enqueue(encoder.encode(events.end))
  controller.close()
  const response = await result
  assert.equal(response.choices[0].message.content, content)
  assert.equal(response.usage?.completion_tokens, 37)
})

test('Flash rejects a stream that ends without a complete response', async () => {
  const flash = new DeepSeekFlash(async () => new Response(events.start, { headers }))
  await assert.rejects(flash.write([], 'fixture', new AbortController().signal),
    (error) => error instanceof AppError && error.issue.code === 'provider')
})

test('cancelling after a visible partial answer aborts Flash without reporting a complete reply', async () => {
  const cancel = new AbortController()
  const flash = new DeepSeekFlash(async (_url, options) => new Response(new ReadableStream<Uint8Array>({
    start(stream) {
      options.signal?.addEventListener('abort', () => stream.error(options.signal?.reason), { once: true })
      stream.enqueue(new TextEncoder().encode(events.start))
    },
  }), { headers }))
  await assert.rejects(flash.write([], 'fixture', cancel.signal, 'document', () => cancel.abort()),
    (error) => error instanceof AppError && error.issue.code === 'cancelled')
})

test('reasoning chunks keep a slow stream alive beyond the idle window', async () => {
  const encoder = new TextEncoder()
  const progress = 'data: {"choices":[{"index":0,"delta":{"reasoning_content":"Working"},"finish_reason":null}]}\n\n'
  const flash = new DeepSeekFlash(async () => {
    let ticks = 0
    let timer: ReturnType<typeof setInterval>
    return new Response(new ReadableStream<Uint8Array>({
      start(stream) {
        timer = setInterval(() => {
          if (++ticks < 6) { stream.enqueue(encoder.encode(progress)); return }
          clearInterval(timer)
          stream.enqueue(encoder.encode(events.start + events.end))
          stream.close()
        }, 35)
      },
      cancel() { clearInterval(timer) },
    }), { headers })
  }, { writeIdleMs: 120, writeTotalMs: 700 })
  const answer = await flash.write([], 'fixture', new AbortController().signal)
  assert.equal(answer.choices[0].message.content, content)
})

test('SSE keep-alive comments do not reset the write idle timer', async () => {
  let timer: ReturnType<typeof setInterval>
  let stopped = false
  const flash = new DeepSeekFlash(async () => new Response(new ReadableStream<Uint8Array>({
    start(stream) {
      const bytes = new TextEncoder().encode(': keep-alive\n\n')
      timer = setInterval(() => stream.enqueue(bytes), 15)
    },
    cancel() { clearInterval(timer); stopped = true },
  }), { headers }), { writeIdleMs: 90, writeTotalMs: 500 })
  await assert.rejects(flash.write([], 'fixture', new AbortController().signal),
    (error) => error instanceof AppError && error.issue.code === 'timeout' && error.issue.message.includes('没有收到生成进展'))
  assert.equal(stopped, true)
})

test('the total write deadline still stops a stream with continuous model output', async () => {
  let timer: ReturnType<typeof setInterval>
  const flash = new DeepSeekFlash(async () => new Response(new ReadableStream<Uint8Array>({
    start(stream) {
      const progress = new TextEncoder().encode('data: {"choices":[{"index":0,"delta":{"content":"Writing"},"finish_reason":null}]}\n\n')
      timer = setInterval(() => stream.enqueue(progress), 15)
    },
    cancel() { clearInterval(timer) },
  }), { headers }), { writeIdleMs: 100, writeTotalMs: 220 })
  await assert.rejects(flash.write([], 'fixture', new AbortController().signal),
    (error) => error instanceof AppError && error.issue.code === 'timeout' && error.issue.message.includes('总时限'))
})
