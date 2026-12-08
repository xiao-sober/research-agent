import { webUrl, type HistoryEntry, type Issue, type Result } from '../shared/contracts'

const date = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' })
const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' })
const fullDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

export function showDate(value: string, full = false): string {
  const timestamp = new Date(value)
  if (Number.isNaN(timestamp.getTime())) return ''
  if (full) return fullDate.format(timestamp)
  return timestamp.toDateString() === new Date().toDateString() ? time.format(timestamp) : date.format(timestamp)
}

export function hostname(url: string): string {
  return webUrl(url)?.hostname.replace(/^www\./, '') ?? url
}

export function issueLabel(issue: Issue): string {
  return issue.status ? `${issue.message}（HTTP ${issue.status}）` : issue.message
}

export async function request<T>(action: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await action()
  } catch {
    return { ok: false, issue: { code: 'local', message: '工作区连接已中断，请重试。' } }
  }
}
export function historyTitle(entry: HistoryEntry) {
  return entry.kind === 'page' ? entry.title || hostname(entry.url) : entry.query
}
