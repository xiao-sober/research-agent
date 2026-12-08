import type { FlashResponse } from '../../src/providers/deepseek/flash'

export function flashEvents(response: FlashResponse, split: number) {
  const { message, finish_reason } = response.choices[0]
  const content = message.content ?? ''
  const data = (value: object) => `data: ${JSON.stringify(value)}\r\n\r\n`
  return {
    start: ': keep-alive\r\n\r\n' +
      data({ choices: [{ index: 0, finish_reason: null, delta: { reasoning_content: 'private fixture reasoning' } }] }) +
      data({ choices: [{ index: 0, finish_reason: null, delta: { content: content.slice(0, split) } }] }),
    end: data({ choices: [{ index: 0, finish_reason: null, delta: { content: content.slice(split) } }] }) +
      data({ choices: [{ index: 0, finish_reason, delta: {} }] }) +
      data({ choices: [], usage: response.usage }) + 'data: [DONE]\r\n\r\n',
  }
}
