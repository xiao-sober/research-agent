const focusLimit = 8
const focusLength = 360
const requestLine = /[？?]$|^(?:[-*]\s+|\d{1,2}[.、)）]\s*|第[一二三四五六七八九十\d]+[问项]|问题\s*[一二三四五六七八九十\d]+|请|另外|最后|接着|分别|再(?:查|找|核对|回答)|(?:来源范围|检索范围|时间范围|日期范围|语言要求|站点限定)[：:]|(?:what|which|how|when|where|why|compare|find|verify)\b)/iu

export function edgeExcerpt(value: string, limit: number) {
  const characters = [...value]
  if (characters.length <= limit) return value
  const head = Math.ceil((limit - 3) / 2)
  return `${characters.slice(0, head).join('')}\n…\n${characters.slice(-(limit - 3 - head)).join('')}`
}

export function questionFocuses(question: string) {
  if (question.length <= 900) return []
  const clauses = [...new Set(question.split(/[\r\n]+|(?<=[。！？；!?;])\s*/u).map((part) => part.trim()).filter(Boolean))]
  const requests = clauses.filter((clause) => requestLine.test(clause))
  const last = clauses.at(-1)
  if (last && requests.length && !requests.includes(last)) requests.push(last)
  const candidates = requests.length ? requests : clauses
  const selected = candidates.length <= focusLimit ? candidates : Array.from({ length: focusLimit }, (_, index) =>
    candidates[Math.round(index * (candidates.length - 1) / (focusLimit - 1))])
  return selected.map((part) => edgeExcerpt(part, focusLength))
}
