import type { DocumentFormat } from '../shared/documents'

export interface TextBlock { startLine: number; endLine: number; text: string }

export function decodeDocumentText(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true }).decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true }).decode(bytes)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch {
    return new TextDecoder('gb18030', { fatal: true }).decode(bytes)
  }
}

export function documentMime(format: DocumentFormat, bytes: Uint8Array): string | undefined {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end))
  if (format === 'txt' || format === 'md') return format === 'md' ? 'text/markdown' : 'text/plain'
  if (format === 'pdf') return ascii(0, 1024).includes('%PDF-') ? 'application/pdf' : undefined
  if (bytes[0] === 137 && ascii(1, 8) === 'PNG\r\n\u001a\n') return 'image/png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
}

export function documentBlocks(text: string): TextBlock[] {
  const lines = text.split('\n')
  const blocks: TextBlock[] = []
  let start = 0
  let buffer: string[] = []
  let length = 0
  const flush = (end: number) => {
    if (buffer.length) blocks.push({ startLine: start + 1, endLine: end, text: buffer.join('\n') })
    buffer = []
    length = 0
  }
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) {
      flush(index)
      continue
    }
    if (line.length > 1000) {
      flush(index)
      const characters = [...line]
      for (let offset = 0; offset < characters.length; offset += 880) {
        blocks.push({ startLine: index + 1, endLine: index + 1, text: characters.slice(offset, offset + 1000).join('') })
        if (offset + 1000 >= characters.length) break
      }
      continue
    }
    if (buffer.length >= 12 || length + line.length > 1000 || /^\s*#{1,6}\s/.test(line)) flush(index)
    if (!buffer.length) start = index
    buffer.push(line)
    length += line.length + 1
  }
  flush(lines.length)
  return blocks
}

export function indexPhrase(value: string) { return `"${value.replaceAll('"', '""')}"` }

const stopWords = new Set(['about', 'the', 'what', 'when', 'how', 'which', 'does', 'from', 'please', 'for', 'with', 'and',
  '文档', '文件', '里面', '什么', '是什', '分别', '多少', '哪个', '请问', '告诉', '一下', '请给', '给出', '根据', '中的', '的值'])

export function documentKeywords(question: string) {
  const words = question.toLowerCase().match(/[a-z0-9][a-z0-9_-]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu) ?? []
  const latin = new Set<string>()
  const groups: string[][] = []
  for (const word of words) {
    if (/^[a-z0-9]/.test(word)) {
      if (!stopWords.has(word)) latin.add(word)
      continue
    }
    for (const segment of word.split(/(?:里面的|里边的|当中的|中的|里的|分别|是什么|以及|[的和与])/u)) {
      const chars = [...segment]
      const grams = new Set<string>()
      for (let i = 0; i < chars.length - 1; i += 1) {
        if (i + 2 < chars.length) grams.add(chars.slice(i, i + 3).join(''))
        grams.add(chars.slice(i, i + 2).join(''))
      }
      const meaningful = [...grams].filter((term) => !stopWords.has(term))
      if (meaningful.length) groups.push(meaningful)
    }
  }
  const terms = new Set([...latin].slice(0, 24))
  const depth = Math.max(0, ...groups.map((group) => group.length))
  for (let i = 0; i < depth && terms.size < 64; i += 1) {
    for (const group of groups) {
      if (group[i]) terms.add(group[i])
      if (terms.size >= 64) break
    }
  }
  return [...terms]
}

export function cleanOcrText(value: string) {
  return value.replace(/<[｜|]ref[｜|]>\s*(?:title|text|table|figure|image|list|caption|equation|header|footer|footnote|code|sub_title)\s*<[｜|]\/ref[｜|]>(?=\s*<[｜|]box)/gi, '')
    .replace(/<[｜|]box[｜|]>[\s\S]*?<[｜|]\/box[｜|]>[ \t]*/g, '')
    .replace(/<[｜|]\/?ref[｜|]>/g, '').replace(/\r\n?/g, '\n').trim()
}
