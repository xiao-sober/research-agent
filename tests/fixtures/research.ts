import type { SearchResult } from '../../src/shared/contracts'
import type { FlashResponse } from '../../src/providers/deepseek/flash'
import { results } from './web'

export const question = '比较 SQLite FTS5 和 PostgreSQL pg_trgm 的短词行为。'
export const supplement = 'pg_trgm LIKE no extractable trigrams site:postgresql.org'
export const gap = '核实 PostgreSQL 对没有可提取三元组的 LIKE 模式如何处理。'
export const firstText = 'SQLite 的 trigram 全文匹配至少需要三个 Unicode 字符。'
export const secondText = 'PostgreSQL 对无法提取三元组的模式执行完整索引扫描。'

export const firstSource: SearchResult = { ...results[0], url: 'https://www.sqlite.org/fts5.html', title: 'SQLite FTS5' }
export const secondSource: SearchResult = { ...results[0], url: 'https://www.postgresql.org/docs/current/pgtrgm.html', title: 'PostgreSQL pg_trgm' }
export const fixturePages = {
  [firstSource.url]: { title: firstSource.title, content: `# SQLite FTS5\n\n${firstText}` },
  [secondSource.url]: { title: secondSource.title, content: `# PostgreSQL pg_trgm\n\n${secondText}` },
}

const usage = { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 10 }

function step(index: number, name: string, args: object): FlashResponse {
  return { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null,
    reasoning_content: `synthetic protocol fixture ${index}`,
    tool_calls: [{ id: `call-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  } }], usage }
}

export const modelRounds: FlashResponse[] = [
  step(1, 'read_web', { sourceId: 'S1', focus: 'SQLite trigram 三个字符' }),
  step(2, 'search_web', { query: supplement, gap }),
  step(3, 'read_web', { sourceId: 'S2', focus: 'PostgreSQL 无法提取三元组 索引扫描' }),
  { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '可以整理', reasoning_content: 'synthetic stop' } }], usage },
]

export const finalRound: FlashResponse = {
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
    findings: [{ text: firstText, citations: [{ id: 'E1' }] }, { text: secondText, citations: [{ id: 'E3' }] }], unresolved: [],
  }) } }], usage,
}
