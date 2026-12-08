import {
  ArrowUpRight, ChevronDown, CircleAlert, ExternalLink, FileSearch, Link2, LoaderCircle, PanelLeft, Pencil, Search,
} from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { queryError, webUrl, type AnswerPreview, type ConversationTurn, type HistoryEntry, type Issue, type Operation, type SearchRecord, type Snapshot, type ThemeMode } from '../shared/contracts'
import { researchError, type ResearchRecord } from '../shared/research'
import type { DocumentAnswer, DocumentImportProgress, LocalDocument } from '../shared/documents'
import { edgeExcerpt } from '../shared/long-question'
import { HistorySidebar } from './HistorySidebar'
import { HistorySearch } from './HistorySearch'
import { AnswerProgress } from './AnswerProgress'
import type { ReaderState } from './Reader'
import { SettingsDialog } from './SettingsDialog'
import { ResearchPanel } from './ResearchPanel'
import { DocumentAnswerContent, DocumentStudio, type DocumentResult } from './DocumentStudio'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/ui/collapsible'
import { TaskComposer } from './TaskComposer'
import { inferTask, type TaskMode } from './task-routing'
import { hostname, issueLabel, request, showDate } from './presentation'

const examples = [
  { label: '搜网页', Icon: Search, text: '"SQLite FTS5" site:sqlite.org' },
  { label: '对比资料', Icon: FileSearch, text: '对比 SQLite FTS5 和 PostgreSQL pg_trgm 的短词检索规则，分别引用原文。' },
  { label: '读取链接', Icon: Link2, text: 'https://docs.python.org/3/library/zoneinfo.html' },
]
type Mode = 'search' | 'read' | 'research' | 'documents'
const brandMark = new URL('./assets/brand-mark.png', import.meta.url).href
const Reader = lazy(() => import('./Reader'))

function mergeHistory(entries: HistoryEntry[], incoming: HistoryEntry[]) {
  return [...new Map([...entries, ...incoming].map((entry) => [entry.threadId ?? entry.id, entry])).values()].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt) || a.kind.localeCompare(b.kind) || b.id.localeCompare(a.id))
}

function applyAppearance(dark: boolean) {
  document.documentElement.dataset.appearance = dark ? 'dark' : 'light'
}

export function App() {
  const [loading, setLoading] = useState(true)
  const [configured, setConfigured] = useState(false)
  const [settings, setSettings] = useState(false)
  const [lookup, setLookup] = useState(false)
  const [theme, setTheme] = useState<ThemeMode>('light')
  const [sidebar, setSidebar] = useState(false)
  const [narrowSidebar, setNarrowSidebar] = useState(() => window.matchMedia('(max-width: 780px)').matches)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('sidebar-collapsed') === 'yes')
  const [overlayReader, setOverlayReader] = useState(() => window.matchMedia('(max-width: 1130px)').matches)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [historyHasMore, setHistoryHasMore] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [mode, setMode] = useState<Mode>('search')
  const [draft, setDraft] = useState('')
  const [taskMode, setTaskMode] = useState<TaskMode>('auto')
  const [attachments, setAttachments] = useState<LocalDocument[]>([])
  const [allDocuments, setAllDocuments] = useState(false)
  const [localPending, setLocalPending] = useState<'import' | 'read' | 'search'>()
  const [importProgress, setImportProgress] = useState<DocumentImportProgress>()
  const [research, setResearch] = useState<ResearchRecord>()
  const [documentTurn, setDocumentTurn] = useState<DocumentAnswer>()
  const [previousTurns, setPreviousTurns] = useState<ConversationTurn[]>([])
  const [hasEarlierTurns, setHasEarlierTurns] = useState(false)
  const [loadingTurns, setLoadingTurns] = useState(false)
  const [documentResult, setDocumentResult] = useState<DocumentResult>()
  const [documentView, setDocumentView] = useState(0)
  const [documentBusy, setDocumentBusy] = useState(false)
  const [record, setRecord] = useState<SearchRecord>()
  const [reader, setReader] = useState<ReaderState>()
  const [operation, setOperation] = useState<Operation>()
  const [issue, setIssue] = useState<Issue>()
  const [notice, setNotice] = useState('')
  const [streamedAnswer, setStreamedAnswer] = useState<AnswerPreview>()
  const input = useRef<HTMLTextAreaElement>(null)
  const resultsScroll = useRef<HTMLDivElement>(null)
  const currentTurn = useRef<HTMLDivElement>(null)
  const sidebarButton = useRef<HTMLButtonElement>(null)
  const historyRequest = useRef(false)
  const action = useRef(false)
  const citationRequest = useRef(0)
  const documentPreviewId = useRef<string>(undefined)
  const activeResearchId = research?.status === 'running' ? research.id : undefined
  const busy = loading || loadingTurns || Boolean(operation) || Boolean(activeResearchId) || documentBusy || Boolean(localPending)
  const conversation = mode === 'research' ? research : mode === 'documents' ? documentTurn : undefined
  const continuing = conversation?.kind === 'research' ? 'research' : conversation ? 'document-ask' : undefined
  const task = inferTask(draft, taskMode, attachments.length > 0 || allDocuments, continuing)
  const startingTurn = operation === 'research' || operation === 'document-ask'

  useEffect(() => {
    if (!activeResearchId) return
    const id = activeResearchId
    let disposed = false
    let timer: number | undefined
    async function refresh() {
      const response = await request(() => window.desktop.getResearch(id))
      if (disposed) return
      if (!response.ok) {
        setIssue(response.issue)
        timer = window.setTimeout(() => void refresh(), 1300)
        return
      }
      setResearch(response.data)
      if (response.data.status === 'running') timer = window.setTimeout(() => void refresh(), 550)
      else {
        setHistory((entries) => entries.map((entry) => entry.kind === 'research' && entry.id === id
          ? { ...entry, status: response.data.status } : entry))
        setStreamedAnswer((preview) => preview?.kind === 'research' && preview.id === id ? undefined : preview)
      }
    }
    void refresh()
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [activeResearchId])

  useEffect(() => {
    const breakpoint = window.matchMedia('(max-width: 1130px)')
    const sidebarBreakpoint = window.matchMedia('(max-width: 780px)')
    function onResize(event: MediaQueryListEvent) { setOverlayReader(event.matches) }
    function onSidebarResize(event: MediaQueryListEvent) {
      setNarrowSidebar(event.matches)
      setSidebar(false)
    }
    breakpoint.addEventListener('change', onResize)
    sidebarBreakpoint.addEventListener('change', onSidebarResize)
    return () => {
      breakpoint.removeEventListener('change', onResize)
      sidebarBreakpoint.removeEventListener('change', onSidebarResize)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = window.desktop.onAppearanceChanged(applyAppearance)
    const cancelPreviewSubscription = window.desktop.onAnswerPreview(setStreamedAnswer)
    const cancelImportSubscription = window.desktop.documents.onImportProgress((progress) => {
      setImportProgress(progress.completed < progress.total ? progress : undefined)
    })
    void request(() => window.desktop.initialize()).then((response) => {
      if (response.ok) {
        setHistory(response.data.history)
        setHistoryHasMore(response.data.historyHasMore)
        setConfigured(response.data.keyConfigured)
        setTheme(response.data.theme)
        applyAppearance(response.data.dark)
      } else setIssue(response.issue)
      setLoading(false)
    })
    return () => { unsubscribe(); cancelPreviewSubscription(); cancelImportSubscription() }
  }, [])

  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && key === 'k' && !settings && !lookup && !busy) {
        event.preventDefault()
        setLookup(true)
      }
      if ((event.ctrlKey || event.metaKey) && key === 'l' && !settings && !lookup && !busy) {
        event.preventDefault()
        setSidebar(false)
        if (overlayReader) {
          citationRequest.current += 1
          setReader(undefined)
        }
        requestAnimationFrame(() => { input.current?.focus(); input.current?.select() })
      }
      if (event.key === 'Escape' && sidebar && !lookup) {
        setSidebar(false)
        requestAnimationFrame(() => sidebarButton.current?.focus())
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [settings, lookup, busy, overlayReader, sidebar])

  const conversationTurnId = conversation?.id
  useEffect(() => {
    if (conversationTurnId || startingTurn) currentTurn.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
    else resultsScroll.current?.scrollTo({ top: 0 })
  }, [mode, record?.id, conversationTurnId, startingTurn])

  function toggleSidebar() {
    if (narrowSidebar) {
      setSidebar(!sidebar)
      if (sidebar) requestAnimationFrame(() => sidebarButton.current?.focus())
    } else {
      const collapsed = !sidebarCollapsed
      localStorage.setItem('sidebar-collapsed', collapsed ? 'yes' : 'no')
      setSidebarCollapsed(collapsed)
    }
  }

  async function loadOlderHistory() {
    const last = history.at(-1)
    if (!last || !historyHasMore || historyRequest.current) return
    historyRequest.current = true
    setLoadingHistory(true)
    setHistoryError('')
    const { createdAt, id, kind } = last
    const result = await request(() => window.desktop.history({ createdAt, id, kind }))
    if (result.ok) {
      setHistory((entries) => mergeHistory(entries, result.data.entries))
      setHistoryHasMore(result.data.hasMore)
    } else setHistoryError(issueLabel(result.issue))
    historyRequest.current = false
    setLoadingHistory(false)
  }

  function changeMode(next: Mode) {
    if (mode !== next) {
      citationRequest.current += 1
      setReader(undefined)
      resetConversation()
    }
    setMode(next)
    setIssue(undefined)
    setNotice('')
  }

  function resetConversation() {
    setPreviousTurns([])
    setHasEarlierTurns(false)
    setResearch(undefined)
    setDocumentTurn(undefined)
  }

  async function loadEarlierTurns() {
    const earliest = previousTurns[0]
    if (!conversation || !earliest || busy || action.current) return
    const scroll = resultsScroll.current
    const distance = scroll ? scroll.scrollHeight - scroll.scrollTop : 0
    action.current = true
    setLoadingTurns(true)
    const response = await request(() => window.desktop.conversation(conversation.kind, conversation.id, earliest.id))
    if (response.ok) {
      setPreviousTurns((turns) => [...response.data.turns, ...turns])
      setHasEarlierTurns(response.data.hasMore)
      requestAnimationFrame(() => { if (scroll) scroll.scrollTop = scroll.scrollHeight - distance })
    } else setIssue(response.issue)
    setLoadingTurns(false)
    action.current = false
  }

  function newTask() {
    if (busy || action.current) return
    changeMode('search')
    setDraft('')
    setTaskMode('auto')
    setAttachments([])
    setAllDocuments(false)
    setDocumentResult(undefined)
    setRecord(undefined)
    resetConversation()
    setReader(undefined)
    setSidebar(false)
    requestAnimationFrame(() => input.current?.focus())
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || action.current) return
    if (!draft.trim() && attachments.length) {
      await openDocument(attachments[0])
      return
    }
    if (task.kind === 'research') {
      await startResearch(task.input)
      return
    }
    if (task.kind === 'read') {
      if (!task.input) {
        setIssue({ code: 'input', message: '请输入完整的 HTTP 或 HTTPS 网页链接。' })
        return
      }
      changeMode('read')
      if (await read(task.input)) setDraft('')
      return
    }
    if (task.kind === 'document-ask' || task.kind === 'document-search') {
      await runDocumentTask(task.kind, task.input)
      return
    }

    const error = queryError(task.input)
    if (error) {
      setIssue({ code: 'input', message: error })
      return
    }
    if (!configured) {
      setSettings(true)
      return
    }

    action.current = true
    changeMode('search')
    setOperation('search')
    setIssue(undefined)
    setNotice('')
    setReader(undefined)
    const response = await request(() => window.desktop.search(task.input))
    if (response.ok) {
      setRecord(response.data.record)
      setDraft('')
      setHistory((entries) => mergeHistory(entries, response.data.history))
    } else if (response.issue.code === 'cancelled') setNotice(response.issue.message)
    else setIssue(response.issue)
    setOperation(undefined)
    action.current = false
  }

  async function startResearch(question: string) {
    const error = researchError(question)
    if (error) {
      setIssue({ code: 'input', message: error })
      return
    }
    if (!configured) {
      setSettings(true)
      return
    }
    action.current = true
    setStreamedAnswer(undefined)
    changeMode('research')
    setOperation('research')
    setIssue(undefined)
    setNotice('')
    citationRequest.current += 1
    setReader(undefined)
    const previous = conversation?.kind === 'research' ? conversation : undefined
    const response = await request(() => window.desktop.startResearch(question, previous?.id))
    if (response.ok) {
      if (previous) setPreviousTurns((turns) => [...turns, previous])
      setResearch(response.data.record)
      setDraft('')
      setHistory((entries) => mergeHistory(entries, response.data.history))
    } else setIssue(response.issue)
    setOperation(undefined)
    action.current = false
  }

  function selectDocuments(files: LocalDocument[]) {
    setAttachments((selected) => [...new Map([...selected, ...files].map((file) => [file.id, file])).values()])
    setAllDocuments(false)
    setIssue(undefined)
  }

  async function importAttachments(files?: File[]) {
    if (busy || action.current) return
    action.current = true
    setLocalPending('import')
    setIssue(undefined)
    setNotice('')
    const result = await request(() => files ? window.desktop.documents.importDropped(files) : window.desktop.documents.import())
    if (result.ok) {
      const { imported, duplicates, failures } = result.data
      if (imported.length || duplicates.length) {
        selectDocuments([...imported, ...duplicates])
        if (mode === 'documents') setDocumentView((value) => value + 1)
      }
      if (failures.length) setIssue({ code: 'local', message: failures.map(({ name, message }) => `${name} · ${message}`).join('\n') })
    } else setIssue(result.issue)
    setLocalPending(undefined)
    action.current = false
    requestAnimationFrame(() => input.current?.focus())
  }

  function showDocumentResult(result: DocumentResult) {
    setDocumentResult(result)
    setDocumentView((value) => value + 1)
  }

  async function openDocument(file: LocalDocument) {
    if (busy || action.current) return
    action.current = true
    setLocalPending('read')
    changeMode('documents')
    const result = await request(() => window.desktop.documents.page(file.id, 1))
    if (result.ok) showDocumentResult({ kind: 'read', page: result.data })
    else setIssue(result.issue)
    setLocalPending(undefined)
    action.current = false
  }

  async function runDocumentTask(kind: 'document-ask' | 'document-search', text: string) {
    const asking = kind === 'document-ask'
    const error = asking ? researchError(text, '文档问题') : !text.trim() || [...text].length > 200 ? '请输入 1 至 200 个字符的检索词。' : undefined
    if (error) {
      setIssue({ code: 'input', message: error })
      return
    }
    if (asking && !attachments.length && !allDocuments) {
      setIssue({ code: 'input', message: '请添加文件、从文档库选择，或勾选使用全部文档。' })
      return
    }
    const ids = attachments.map(({ id }) => id)
    const scope = ids.length ? ids : undefined
    action.current = true
    changeMode('documents')
    if (asking) {
      const previewId = crypto.randomUUID()
      documentPreviewId.current = previewId
      setStreamedAnswer(undefined)
      setOperation('document-ask')
      const previous = conversation?.kind === 'document-answer' ? conversation : undefined
      const response = await request(() => window.desktop.documents.ask(text, scope, previewId, previous?.id))
      if (response.ok) {
        if (previous) setPreviousTurns((turns) => [...turns, previous])
        onDocumentAnswer(response.data)
        setDraft('')
        const updated = await request(() => window.desktop.history())
        if (updated.ok) setHistory((entries) => mergeHistory(entries, updated.data.entries))
      }
      else if (response.issue.code === 'cancelled') setNotice(response.issue.message)
      else if (response.issue.code === 'setup') setSettings(true)
      else setIssue(response.issue)
      documentPreviewId.current = undefined
      setStreamedAnswer(undefined)
      setOperation(undefined)
    } else {
      setLocalPending('search')
      const response = await request(() => window.desktop.documents.search(text, scope))
      if (response.ok) {
        showDocumentResult({ kind: 'find', term: text, hits: response.data })
        setDraft('')
      }
      else setIssue(response.issue)
      setLocalPending(undefined)
    }
    action.current = false
  }

  async function read(address: string, title?: string, refresh = false) {
    if (busy || action.current) return
    const link = webUrl(address)
    if (!link) {
      setIssue({ code: 'input', message: '来源提供的链接无法作为网页打开。' })
      return
    }
    action.current = true
    setOperation('read')
    setIssue(undefined)
    setNotice('')
    setReader({ status: 'loading', url: link.href, title })
    const response = await request(() => window.desktop.read(link.href, refresh))
    if (response.ok) {
      setHistory((entries) => mergeHistory(entries, response.data.history))
      setReader({ status: 'ready', url: link.href, record: response.data.record, cached: response.data.cached })
    } else if (response.issue.code === 'cancelled') {
      setReader(undefined)
      setNotice(response.issue.message)
    } else if (response.issue.code === 'setup') {
      setReader(undefined)
      setSettings(true)
    } else setReader({ status: 'error', url: link.href, issue: response.issue })
    setOperation(undefined)
    action.current = false
    return response.ok
  }

  async function openHistory(entry: HistoryEntry) {
    if (busy || action.current) return
    action.current = true
    citationRequest.current += 1
    setIssue(undefined)
    setNotice('')
    setSidebar(false)
    const { kind, id } = entry
    if (kind === 'research' || kind === 'document-answer') {
      const result = await request(() => window.desktop.conversation(kind, id))
      if (result.ok && result.data.turns.length) {
        const latest = result.data.turns.at(-1)!
        resetAfterHistory()
        setPreviousTurns(result.data.turns.slice(0, -1))
        setHasEarlierTurns(result.data.hasMore)
        await showHistoryRecord(latest)
      } else if (!result.ok) setIssue(result.issue)
      action.current = false
      return
    }
    const response = await request(() => window.desktop.openHistory({ kind: entry.kind, id: entry.id }))
    if (!response.ok) setIssue(response.issue)
    else {
      resetAfterHistory()
      await showHistoryRecord(response.data)
    }
    action.current = false
  }

  function resetAfterHistory() {
    resetConversation()
    setDraft('')
    setTaskMode('auto')
    setAllDocuments(false)
    setAttachments([])
    setReader(undefined)
  }

  async function showHistoryRecord(record: SearchRecord | ResearchRecord | DocumentAnswer | Snapshot) {
    if (record.kind === 'search') {
      setMode('search')
      setRecord(record)
    } else if (record.kind === 'research') {
      setMode('research')
      setResearch(record)
    } else if (record.kind === 'document-answer') {
      setMode('documents')
      setDocumentTurn(record)
      const ids = record.documentIds ?? (record.documentId ? [record.documentId] : [])
      const documents = ids.length ? await request(() => window.desktop.documents.list()) : undefined
      setAttachments(documents?.ok ? documents.data.filter(({ id }) => ids.includes(id)) : [])
      showDocumentResult({ kind: 'ask', answer: record })
    } else {
      setMode('read')
      setReader({ status: 'ready', url: record.url, record, cached: true })
    }
  }

  function onDocumentAnswer(answer: DocumentAnswer) {
    setDocumentTurn(answer)
    showDocumentResult({ kind: 'ask', answer })
  }

  async function openCitation(turn: string, id: string) {
    const generation = ++citationRequest.current
    const response = await request(() => window.desktop.openCitation(turn, id))
    if (generation !== citationRequest.current) return
    if (!response.ok) setIssue(response.issue)
    else {
      const { snapshot, ...locator } = response.data
      setReader({ status: 'ready', url: snapshot.url, record: snapshot, cached: true, locator })
    }
  }

  async function openEarlierDocumentCitation(turn: string, id: string) {
    if (!documentTurn) return
    const generation = ++citationRequest.current
    const response = await request(() => window.desktop.documents.cite(turn, id))
    if (generation !== citationRequest.current) return
    if (response.ok) showDocumentResult({ kind: 'ask', answer: documentTurn,
      reading: { page: response.data.page, locator: response.data.evidence } })
    else setIssue(response.issue)
  }

  async function openExternal(address: string) {
    const response = await request(() => window.desktop.openExternal(address))
    if (!response.ok) setIssue(response.issue)
  }

  async function cancel(kind: Operation) {
    const response = await request(() => window.desktop.cancel(kind))
    if (!response.ok) setIssue(response.issue)
  }

  const activeEntry = mode === 'documents' || mode === 'research' ? conversation?.id
    : reader?.status === 'ready' ? reader.record.id : record?.id
  const hasResults = mode === 'search' && record && operation !== 'search'
  const hasResearch = mode === 'research' && research && operation !== 'research'
  const pendingPrompt = operation === 'search' || operation === 'research' || operation === 'document-ask' || localPending === 'search'
  const prompt: { text: string; mode: TaskMode } | undefined = pendingPrompt ? { text: draft, mode: task.kind }
    : hasResults ? { text: record.query, mode: 'search' }
    : hasResearch ? { text: research.query, mode: 'research' }
    : mode === 'documents' && documentResult?.kind === 'ask' ? { text: documentResult.answer.query, mode: 'document-ask' }
    : mode === 'documents' && documentResult?.kind === 'find' ? { text: documentResult.term, mode: 'document-search' }
    : undefined
  const populated = Boolean(prompt || mode === 'documents' || reader)
  const webPreview = streamedAnswer?.kind === 'research' && streamedAnswer.id === activeResearchId ? streamedAnswer.findings : undefined
  const documentPreview = streamedAnswer?.kind === 'document-ask' && streamedAnswer.id === documentPreviewId.current ? streamedAnswer.findings : undefined

  return (
    <div className="app-frame" onDragOver={(event) => {
      if (event.dataTransfer.types.includes('Files')) event.preventDefault()
    }} onDrop={(event) => {
      if (event.dataTransfer.types.includes('Files')) event.preventDefault()
    }}>
      <div className={`workspace${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      <HistorySidebar logo={brandMark} entries={history} selected={activeEntry} disabled={busy} expanded={sidebar}
        collapsed={sidebarCollapsed} narrow={narrowSidebar} inLibrary={mode === 'documents'} configured={configured}
        hasMore={historyHasMore} loadingMore={loadingHistory} historyError={historyError} onToggle={toggleSidebar}
        onMore={() => void loadOlderHistory()} onNew={newTask} onOpen={(entry) => void openHistory(entry)}
        onLookup={() => setLookup(true)}
        onLibrary={() => { setSidebar(false); changeMode('documents') }}
        onSettings={() => { setSidebar(false); setSettings(true) }} />
      <div className="main-shell" inert={narrowSidebar && sidebar}>
        <header className="toolbar">
          <div className="toolbar-title">
            <button ref={sidebarButton} type="button" className="icon-button sidebar-toggle" aria-label="显示历史侧栏"
              aria-expanded={sidebar} onClick={toggleSidebar}><PanelLeft size={19} /></button>
            <span>{mode === 'documents' ? '文档工作区' : mode === 'research' ? '智能研究' : mode === 'read' && reader ? '网页阅读' : '工作台'}</span>
          </div>
        </header>
        <div className={`main-split${reader ? ' with-reader' : ''}`}>
          <main className={`search-pane${populated ? ' has-results' : ''}`} inert={overlayReader && Boolean(reader)}>
            <div ref={resultsScroll} className="results-scroll" hidden={!populated}>
              <div className={`search-content${mode === 'documents' ? ' document-stage' : ''}`}>
              {hasEarlierTurns && <button type="button" className="text-button earlier-turns" disabled={busy}
                onClick={() => void loadEarlierTurns()}>{loadingTurns ? '正在加载…' : '查看更早的问答'}</button>}
              {previousTurns.map((turn) => <Collapsible className="previous-turn" key={turn.id}>
                <CollapsibleTrigger className="previous-turn-trigger"><ChevronDown size={16} /><span>{edgeExcerpt(turn.query, 240)}</span></CollapsibleTrigger>
                <CollapsibleContent className="previous-turn-body">
                  {turn.query.length > 240 && <p className="previous-turn-question">{turn.query}</p>}
                  {turn.kind === 'research' ? <ResearchPanel record={turn} onCancel={() => void cancel('research')}
                    onCitation={(id) => void openCitation(turn.id, id)} />
                    : <DocumentAnswerContent answer={turn} disabled={busy} onCitation={(id) => void openEarlierDocumentCitation(turn.id, id)} />}
                </CollapsibleContent>
              </Collapsible>)}
              <div ref={currentTurn} className="current-turn" />
              {prompt && <div className="prompt-turn">
                <button type="button" className="icon-button edit-prompt" aria-label="编辑原始输入" title="编辑原始输入" disabled={busy}
                  onClick={() => { setDraft(prompt.text); setTaskMode(prompt.mode); input.current?.focus() }}><Pencil size={16} /></button>
                {prompt.text.length > 400 ? <Collapsible key={prompt.text} className="prompt-bubble">
                  <p className="prompt-summary">{edgeExcerpt(prompt.text, 240)}</p>
                  <CollapsibleContent><p>{prompt.text}</p></CollapsibleContent>
                  <CollapsibleTrigger className="text-button prompt-expand"><ChevronDown size={14} />
                    <span className="prompt-expand-label">展开完整问题</span><span className="prompt-collapse-label">收起问题</span>
                  </CollapsibleTrigger>
                </Collapsible> : <p>{prompt.text}</p>}
              </div>}
              {operation === 'search' && <div role="status" className="feedback"><LoaderCircle className="spinner" size={16} /> 正在搜索…
                <button type="button" className="text-button" onClick={() => void cancel('search')}>停止搜索</button>
              </div>}
              {operation === 'research' && <div role="status" className="feedback"><LoaderCircle className="spinner" size={16} /> 正在准备研究…</div>}
              {operation === 'document-ask' && <div role="status" className="feedback"><LoaderCircle className="spinner" size={16} /> 正在整理文档证据…
                <button type="button" className="text-button" onClick={() => void cancel('document-ask')}>停止问答</button>
              </div>}
              {operation === 'document-ask' && !!documentPreview?.length && <AnswerProgress findings={documentPreview} />}
              {localPending === 'search' && <div role="status" className="feedback"><LoaderCircle className="spinner" size={16} /> 正在检索本地文档…</div>}
              {mode === 'read' && reader && <div className="read-context">
                <Link2 size={23} /><h1>网页正文</h1><p>{reader.url}</p>
              </div>}
              {hasResults && <section className="results" aria-labelledby="results-title">
                <div className="results-heading">
                  <h1 id="results-title">搜索结果</h1>
                  <span>{record.results.length} 条结果</span>
                </div>
                {record.results.length === 0 && <p className="no-results">DeepSeek 没有返回匹配结果。可以修改搜索词后再试。</p>}
                <ol className="result-list">
                  {record.results.map((result, index) => {
                    const selected = reader && reader.url === webUrl(result.url)?.href
                    const date = result.date ? showDate(result.date, true).split(' ')[0] : ''
                    return (
                      <li className={`result-item${selected ? ' selected' : ''}`} key={`${index}:${result.url}`}>
                        <div className="result-content">
                          <div className="result-source"><span className="source-icon"><ExternalLink size={12} /></span>
                            <span>{result.site_name || hostname(result.url)}</span>{date && <time dateTime={result.date ?? undefined}>{date}</time>}
                          </div>
                          <button className="result-title" type="button" disabled={busy} onClick={() => void read(result.url, result.title)}>
                            {result.title || hostname(result.url)}
                          </button>
                          <span className="result-url" title={result.url}>{result.url}</span>
                          {(result.snippet || result.summary) && <p>{result.snippet || result.summary}</p>}
                        </div>
                        <button className="result-link icon-button" type="button" aria-label={`打开原网页 ${result.title || hostname(result.url)}`}
                          title="在浏览器中打开" onClick={() => void openExternal(result.url)}><ArrowUpRight size={17} /></button>
                      </li>
                    )
                  })}
                </ol>
              </section>}
              {hasResearch && <ResearchPanel key={research.id} record={research} preview={webPreview} onCancel={() => void cancel('research')} onCitation={(id) => void openCitation(research.id, id)} />}
              {mode === 'documents' && documentTurn && documentResult?.kind !== 'ask' && !startingTurn
                && <button className="text-button earlier-turns" type="button" onClick={() => showDocumentResult({ kind: 'ask', answer: documentTurn })}>返回最新文档回答</button>}
              {mode === 'documents' && <div hidden={operation === 'document-ask'}><DocumentStudio key={documentView} result={documentResult}
                selectedIds={attachments.map(({ id }) => id)} busy={busy}
                onToggleFile={(file) => {
                  if (attachments.some(({ id }) => id === file.id)) setAttachments((files) => files.filter(({ id }) => id !== file.id))
                  else {
                    selectDocuments([file])
                    if (taskMode !== 'document-search') setTaskMode('auto')
                  }
                  input.current?.focus()
                }} onBusy={setDocumentBusy} /></div>}
              </div>
            </div>
            <div className="composer-dock">
              <div className="composer-inner">
                {!populated && <div className="welcome">
                  <img className="hero-mark" src={brandMark} alt="" />
                  <h1>想查些什么？</h1>
                </div>}
                {importProgress && <div className="import-progress" role="status">
                  <span>正在导入 {importProgress.completed}/{importProgress.total} 个文件</span>
                  <progress aria-label="文件导入进度" max={importProgress.total} value={importProgress.completed} />
                </div>}
                {issue && <div role="alert" className="feedback error"><CircleAlert size={17} /><span>{issueLabel(issue)}</span>
                  {(issue.code === 'authentication' || issue.code === 'setup') && <button type="button" className="text-button" onClick={() => setSettings(true)}>打开设置</button>}
                </div>}
                {notice && <div role="status" className="feedback">{notice}</div>}
                <TaskComposer field={input} value={draft} mode={taskMode} task={task.kind} taskInput={task.input} attachments={attachments}
                  allDocuments={allDocuments} invalid={issue?.code === 'input'} busy={busy} importing={localPending === 'import'}
                  continuing={Boolean(continuing && continuing === task.kind)}
                  onChange={(value) => { setDraft(value); setIssue(undefined); setNotice('') }}
                  onMode={(value) => { setTaskMode(value); setIssue(undefined); setNotice('') }}
                  onAttach={() => void importAttachments()} onDropFiles={(files) => void importAttachments(files)}
                  onOpenFile={(file) => void openDocument(file)}
                  onRemove={(file) => setAttachments((files) => files.filter(({ id }) => id !== file.id))}
                  onAllDocuments={(all) => { setAllDocuments(all); setIssue(undefined) }}
                  onSubmit={(event) => void submit(event)} />
                {!populated && <div className="examples" aria-label="输入示例">
                  {examples.map(({ label, text, Icon }) => <button type="button" key={label} disabled={busy} onClick={() => {
                    setDraft(text); setTaskMode('auto'); setIssue(undefined); input.current?.focus()
                  }}><Icon size={15} />{label}</button>)}
                </div>}
              </div>
            </div>
          </main>
          {reader && <Suspense fallback={<aside className="reader"><div className="center-state" role="status">
            <LoaderCircle className="spinner" size={20} />正在打开阅读面板…
          </div></aside>}><Reader reader={reader} busy={busy} onClose={() => {
            citationRequest.current += 1
            setReader(undefined)
            if (overlayReader) requestAnimationFrame(() => input.current?.focus())
          }} onCancel={() => void cancel('read')} onSettings={() => setSettings(true)}
            onRefresh={(address) => void read(address, undefined, true)} onOpenExternal={(address) => void openExternal(address)} /></Suspense>}
        </div>
      </div>
      </div>
      {lookup && <HistorySearch onOpen={(entry) => void openHistory(entry)} onClose={() => setLookup(false)} />}
      {settings && <SettingsDialog configured={configured} theme={theme} onTheme={(mode, dark) => {
        setTheme(mode)
        applyAppearance(dark)
      }} onClose={() => {
        setSettings(false)
        if (narrowSidebar) requestAnimationFrame(() => sidebarButton.current?.focus())
      }} onSaved={() => {
        setConfigured(true)
        setIssue(undefined)
        setNotice('API Key 已保存在本机。')
      }} />}
    </div>
  )
}
