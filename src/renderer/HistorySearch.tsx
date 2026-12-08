import { ArrowUpRight, LoaderCircle, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { HISTORY_TERM_LIMIT, type HistoryCursor, type HistoryEntry, type HistoryPage } from '../shared/contracts'
import { historyKinds } from './HistorySidebar'
import { historyTitle, issueLabel, request, showDate } from './presentation'

function HistoryMatches({ term, onOpen }: { term: string; onOpen: (entry: HistoryEntry) => void }) {
  const [page, setPage] = useState<HistoryPage>({ entries: [], hasMore: false })
  const [cursor, setCursor] = useState<HistoryCursor>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let disposed = false
    const timer = window.setTimeout(async () => {
      const result = await request(() => window.desktop.history(cursor, term))
      if (disposed) return
      if (result.ok) setPage((current) => ({ entries: [...current.entries, ...result.data.entries], hasMore: result.data.hasMore }))
      else setError(issueLabel(result.issue))
      setLoading(false)
    }, cursor ? 0 : 120)
    return () => { disposed = true; clearTimeout(timer) }
  }, [cursor, term])

  return <div className="history-matches" aria-live="polite">
    {loading && !page.entries.length && <p className="lookup-state"><LoaderCircle size={15} className="spinner" /> 正在查找…</p>}
    {error && <p className="lookup-state" role="alert">{error}</p>}
    {!loading && !error && !page.entries.length && <p className="lookup-state">{term ? '没有找到匹配的历史记录。' : '还没有历史记录。'}</p>}
    {!!page.entries.length && <>
      <h3>{term ? '匹配记录' : '最近记录'}</h3>
      <ul>
        {page.entries.map((entry) => {
          const { Icon, label, action } = historyKinds[entry.kind]
          const title = historyTitle(entry)
          return <li key={entry.id}><button type="button" className="lookup-result" aria-label={`${action} ${title}`}
            title={title} onClick={() => onOpen(entry)}>
            <Icon size={17} /><span><strong>{title}</strong><small>{label} · {showDate(entry.createdAt, true)}</small></span>
            <ArrowUpRight size={15} className="lookup-arrow" />
          </button></li>
        })}
      </ul>
      {!error && page.hasMore && <button type="button" className="text-button lookup-more" disabled={loading} onClick={() => {
        const { createdAt, id, kind } = page.entries[page.entries.length - 1]
        setLoading(true)
        setCursor({ createdAt, id, kind })
      }}>{loading ? '正在加载…' : '显示更多'}</button>}
    </>}
  </div>
}

export function HistorySearch({ onOpen, onClose }: { onOpen: (entry: HistoryEntry) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const term = query.trim()

  useEffect(() => {
    dialog.current?.showModal()
    field.current?.focus()
  }, [])

  return <dialog ref={dialog} className="lookup-dialog" closedby="any" aria-labelledby="lookup-title" onClose={onClose}
    onKeyDown={(event) => {
      if (event.target !== field.current || (event.key !== 'ArrowDown' && event.key !== 'Enter') || event.nativeEvent.isComposing) return
      const first = dialog.current?.querySelector<HTMLButtonElement>('.lookup-result')
      if (!first) return
      event.preventDefault()
      if (event.key === 'ArrowDown') first.focus()
      else first.click()
    }}>
    <h2 id="lookup-title" className="visually-hidden">搜索历史</h2>
    <div className="lookup-heading">
      <Search size={20} />
      <input ref={field} type="search" aria-label="历史搜索词" placeholder="搜索历史标题、原始问题或网页地址"
        maxLength={HISTORY_TERM_LIMIT} spellCheck={false} value={query} onChange={(event) => setQuery(event.target.value)} />
      <button type="button" className="icon-button" aria-label="关闭历史搜索" onClick={() => dialog.current?.close()}><X size={19} /></button>
    </div>
    <HistoryMatches key={term} term={term} onOpen={(entry) => { dialog.current?.close(); onOpen(entry) }} />
  </dialog>
}
