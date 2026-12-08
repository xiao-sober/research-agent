import { z } from 'zod'
import { AppError } from '../providers/deepseek/client'
import type { Passage, ResearchAnswer } from '../shared/research'

const answerSchema = z.object({
  findings: z.array(z.object({ text: z.string().trim().min(1).max(1800),
    citations: z.array(z.object({ id: z.string(), quote: z.string().trim().min(1).max(900).optional() })).max(12) })).max(16),
  unresolved: z.array(z.string().trim().min(1).max(1200)).max(16),
})

function normalize(value: string) { return value.replace(/\s+/g, ' ').trim() }

export function validateAnswer(content: string, sources: { passages: readonly Pick<Passage, 'id' | 'text'>[] }[]): ResearchAnswer {
  let draft: unknown
  try { draft = JSON.parse(content) } catch {
    throw new AppError({ code: 'provider', message: 'Flash 返回的回答格式不完整，已保留原文证据。' })
  }
  const parsed = answerSchema.safeParse(draft)
  if (!parsed.success) throw new AppError({ code: 'provider', message: 'Flash 返回的回答格式不完整，已保留原文证据。' })

  const passages = new Map(sources.flatMap((source) => source.passages.map((passage) => [passage.id, passage] as const)))
  let invalid = false
  const findings: ResearchAnswer['findings'] = []
  for (const finding of parsed.data.findings) {
    const citations: typeof finding.citations = []
    for (const citation of finding.citations) {
      const passage = passages.get(citation.id)
      if (!passage || (citation.quote && !normalize(passage.text).includes(normalize(citation.quote)))) {
        invalid = true
      } else if (!citations.some(({ id }) => id === citation.id)) citations.push(citation)
    }
    if (citations.length) findings.push({ text: finding.text, citations })
    else invalid = true
  }
  return { findings, unresolved: invalid
    ? [...parsed.data.unresolved, '部分回答未能匹配已保存的证据，已省略对应引用或结论。']
    : parsed.data.unresolved }
}
