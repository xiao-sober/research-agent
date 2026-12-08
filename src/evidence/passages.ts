const ignored = new Set(['about', 'and', 'for', 'from', 'into', 'that', 'the', 'this', 'what', 'with', 'www'])

function terms(value: string) {
  const words = value.toLowerCase().match(/[a-z0-9][a-z0-9_.-]{1,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu) ?? []
  const keys = new Set<string>()
  for (const word of words) {
    if (ignored.has(word)) continue
    if (/^[a-z0-9]/.test(word)) keys.add(word)
    else {
      const chars = [...word]
      for (let i = 1; i < chars.length; i += 1) keys.add(chars[i - 1] + chars[i])
    }
  }
  return [...keys].slice(0, 60)
}

export function findPassages(markdown: string, focus: string, question: string) {
  const lines = markdown.split(/\r?\n/)
  const focusTerms = terms(focus)
  const questionTerms = terms(question)
  const passages: { startLine: number; endLine: number; text: string; score: number }[] = []
  let index = 0
  let heading = ''
  while (index < lines.length) {
    if (!lines[index].trim()) {
      index += 1
      continue
    }
    const start = index
    const textLines = [lines[index]]
    index += 1
    let length = textLines[0].length
    const section = /^\s{0,3}#{1,6}\s/.test(textLines[0])
    if (section) heading = textLines[0].slice(0, 250).toLowerCase()
    while (index < lines.length && lines[index].trim() && !/^\s{0,3}#{1,6}\s/.test(lines[index]) &&
      length + lines[index].length < 1050 && textLines.length < 8) {
      textLines.push(lines[index])
      length += lines[index].length + 1
      index += 1
    }
    const text = textLines.join('\n').slice(0, 1200)
    const lower = text.toLowerCase()
    const score = focusTerms.reduce((sum, term) => sum + (lower.includes(term) ? 5 : heading.includes(term) ? 1 : 0), 0) +
      questionTerms.reduce((sum, term) => sum + Number(lower.includes(term)), 0) +
      Math.min(text.length / 200, 1) - Number(section && textLines.length === 1)
    passages.push({ startLine: start + 1, endLine: index, text, score })
  }
  return passages.sort((a, b) => b.score - a.score || a.startLine - b.startLine).slice(0, 4)
    .map(({ startLine, endLine, text }) => ({ startLine, endLine, text }))
}
