import { BookOpenText, Check, FileImage, FileText, LoaderCircle, Plus, ScanText, Search, Upload, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DocumentAnswer, DocumentHit, DocumentPage, LocalDocument } from '../shared/documents'
import { DocumentReader, type DocumentLocator } from './DocumentReader'
import { issueLabel, request } from './presentation'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs'

const formats = { txt: 'TXT', md: 'Markdown', pdf: 'PDF', image: '图片' } as const
type Pane = 'read' | 'find' | 'ask'
type Job = 'import' | 'ocr'
export type DocumentResult = { kind: 'read'; page: DocumentPage } | { kind: 'find'; term: string; hits: DocumentHit[] } |
  { kind: 'ask'; answer: DocumentAnswer; reading?: { page: DocumentPage; locator: DocumentLocator } }

interface Props {
  result?: DocumentResult
  selectedIds: string[]
  busy: boolean
  onToggleFile: (file: LocalDocument) => void
  onBusy: (busy: boolean) => void
}

function OcrConsent({ page, onConfirm, onClose }: { page: DocumentPage; onConfirm: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="settings ocr-dialog" closedby="any" aria-labelledby="ocr-title" onClose={onClose}>
    <div className="dialog-heading"><span className="dialog-icon"><ScanText size={21} /></span>
      <button className="icon-button" type="button" aria-label="关闭 OCR 确认" onClick={() => dialog.current?.close()}><X size={19} /></button></div>
    <h2 id="ocr-title">发送本页进行 OCR</h2>
    <p><strong>{page.document.name}</strong>{page.document.format === 'pdf' ? ` · 第 ${page.page} 页` : ''}</p>
    <p>仅把所选页面的图像发送到 DeepSeek OCR。识别结果会保存到本机，原文件保留。</p>
    <div className="dialog-actions">
      <button className="plain-button" type="button" onClick={() => dialog.current?.close()}>取消</button>
      <button className="primary-button" type="button" onClick={() => {
        dialog.current?.close()
        onConfirm()
      }}>确认发送本页</button>
    </div>
  </dialog>
}

export function DocumentStudio({ result, selectedIds, busy, onToggleFile, onBusy }: Props) {
  const [documents, setDocuments] = useState<LocalDocument[]>([])
  const reading = result?.kind === 'ask' ? result.reading : undefined
  const [pane, setPane] = useState<Pane>(reading ? 'read' : result?.kind ?? 'read')
  const [page, setPage] = useState(result?.kind === 'read' ? result.page : reading?.page)
  const [locator, setLocator] = useState<DocumentLocator | undefined>(reading?.locator)
  const [issue, setIssue] = useState('')
  const [notice, setNotice] = useState('')
  const [job, setJob] = useState<Job>()
  const [consent, setConsent] = useState(false)
  const [loading, setLoading] = useState(true)
  const openSequence = useRef(0)
  const disabled = busy || Boolean(job)
  const found = result?.kind === 'find' ? result : undefined
  const answer = result?.kind === 'ask' ? result.answer : undefined

  useEffect(() => {
    let active = true
    void request(() => window.desktop.documents.list()).then((result) => {
      if (!active) return
      if (result.ok) setDocuments(result.data)
      else setIssue(issueLabel(result.issue))
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    onBusy(!!job)
    return () => onBusy(false)
  }, [job, onBusy])

  async function refresh() {
    const result = await request(() => window.desktop.documents.list())
    if (result.ok) setDocuments(result.data)
    else setIssue(issueLabel(result.issue))
  }

  async function open(id: string, number: number, position?: DocumentLocator) {
    const sequence = ++openSequence.current
    setIssue('')
    const result = await request(() => window.desktop.documents.page(id, number))
    if (sequence !== openSequence.current) return
    if (result.ok) {
      setPage(result.data)
      setLocator(position)
      setPane('read')
    } else setIssue(issueLabel(result.issue))
  }

  async function importDocuments() {
    setJob('import')
    setIssue('')
    setNotice('')
    const result = await request(() => window.desktop.documents.import())
    if (result.ok) {
      const { imported, duplicates, failures } = result.data
      if (imported.length || duplicates.length) {
        await refresh()
        const first = imported[0] ?? duplicates[0]
        await open(first.id, 1)
        setNotice([imported.length ? `已导入 ${imported.length} 份文档` : '', duplicates.length ? `${duplicates.length} 份已在文档库` : ''].filter(Boolean).join('，'))
      }
      if (failures.length) setIssue(failures.map(({ name, message }) => `${name} · ${message}`).join('\n'))
    } else setIssue(issueLabel(result.issue))
    setJob(undefined)
  }

  async function identify() {
    if (!page) return
    setJob('ocr')
    setIssue('')
    setNotice('')
    const result = await request(() => window.desktop.documents.ocr(page.document.id, page.page))
    if (result.ok) {
      setPage(result.data)
      setLocator(undefined)
      await refresh()
    } else setIssue(issueLabel(result.issue))
    setJob(undefined)
  }

  async function stop() {
    const result = await request(() => window.desktop.cancel('ocr'))
    if (!result.ok) setIssue(issueLabel(result.issue))
  }

  async function cite(ref: string) {
    if (!answer) return
    const sequence = ++openSequence.current
    setIssue('')
    const result = await request(() => window.desktop.documents.cite(answer.id, ref))
    if (sequence !== openSequence.current) return
    if (result.ok) {
      setPage(result.data.page)
      setLocator(result.data.evidence)
      setPane('read')
    } else setIssue(issueLabel(result.issue))
  }

  function change(next: Pane) {
    openSequence.current += 1
    setIssue('')
    setNotice('')
    setPane(next)
  }

  const reader = page ? <DocumentReader key={`${page.document.id}:${page.page}:${page.version}:${locator?.startLine ?? ''}`}
    page={page} locator={locator} disabled={disabled} indexing={job === 'ocr'} onOpen={(id, number) => void open(id, number)}
    onOcr={() => setConsent(true)} onStop={() => void stop()} /> : <div className="document-empty"><BookOpenText size={27} />
      <p>{documents.length ? '选择一份文件开始阅读。' : '导入文档后，就可以在这里阅读和检索。'}</p>
    </div>
  return <section className="document-studio" aria-labelledby="doc-library-title">
    <header className="document-titlebar">
      <div><h1 id="doc-library-title">文档库</h1><p>{documents.length ? `${documents.length} 份本地文档` : '在本机导入、检索和查阅资料。'}</p></div>
      <button type="button" className="plain-button" disabled={disabled} onClick={() => void importDocuments()}>
        {job === 'import' ? <LoaderCircle size={16} className="spinner" /> : <Upload size={16} />} {job === 'import' ? '导入中…' : '导入文件'}
      </button>
    </header>
    {notice && <p className="feedback" role="status">{notice}</p>}
    {issue && <p className="feedback error doc-issue" role="alert">{issue}</p>}
    <div className="document-shell">
      <nav className="document-library" aria-label="已导入文档">
        <h2>文件</h2>
        {loading && <p role="status">正在加载…</p>}
        {!loading && documents.length === 0 && <p>支持 TXT、Markdown、PDF、PNG、JPEG 和 WebP。</p>}
        <ul>{documents.map((doc) => {
          const selected = selectedIds.includes(doc.id)
          return <li className="doc-file-row" key={doc.id}>
          <button type="button" className="doc-file" disabled={disabled} aria-label={`打开文档 ${doc.name}`} aria-current={page?.document.id === doc.id ? 'true' : undefined}
            onClick={() => void open(doc.id, 1)}>
            {doc.format === 'image' ? <FileImage size={17} /> : <FileText size={17} />}
            <span><strong title={doc.name}>{doc.name}</strong><small>{formats[doc.format]} · {doc.indexedPages}/{doc.pages} 页已索引</small></span>
          </button>
          <button className="icon-button doc-use" type="button" disabled={disabled} aria-pressed={selected}
            aria-label={`用于本次任务 ${doc.name}`} title={selected ? '从本次任务移除' : '添加到本次任务'}
            onClick={() => onToggleFile(doc)}>{selected ? <Check size={16} /> : <Plus size={16} />}</button>
        </li>})}</ul>
      </nav>
      {found || answer ? <Tabs className="document-main" value={pane} onValueChange={(value) => change(value as Pane)} activationMode="manual">
        <TabsList className="document-modes" aria-label="文档结果视图">
          <TabsTrigger value="read" disabled={disabled}><BookOpenText size={15} /> 阅读</TabsTrigger>
          {found && <TabsTrigger value="find" disabled={disabled}><Search size={15} /> 检索结果</TabsTrigger>}
          {answer && <TabsTrigger value="ask" disabled={disabled}><FileText size={15} /> 问答结果</TabsTrigger>}
        </TabsList>
        <TabsContent value="read">{reader}</TabsContent>
        {found && <TabsContent value="find" className="document-mode">
          <div className="document-results">
            <h2>检索结果</h2>
            <p role="status">{found.hits.length ? `${found.hits.length}${found.hits.length === 60 ? '+' : ''} 条匹配片段` : '当前范围内没有匹配文本。'}</p>
            <ul>{found.hits.map((hit, index) => <li key={`${hit.version}:${hit.startLine}:${index}`}>
              <button type="button" disabled={disabled} onClick={() => void open(hit.documentId, hit.page, hit)}>
                <strong>{hit.name}</strong><small>{hit.format === 'pdf' || hit.format === 'image' ? `第 ${hit.page} 页 · ` : ''}第 {hit.startLine} 行</small>
                <span>{hit.text}</span>
              </button>
            </li>)}</ul>
          </div>
        </TabsContent>}
        {answer && <TabsContent value="ask" className="document-mode">
          <DocumentAnswerContent answer={answer} disabled={disabled} onCitation={(id) => void cite(id)} />
        </TabsContent>}
      </Tabs> : <div className="document-main">{reader}</div>}
    </div>
    {consent && page && <OcrConsent page={page} onClose={() => setConsent(false)} onConfirm={() => void identify()} />}
  </section>
}

export function DocumentAnswerContent({ answer, disabled, onCitation }: {
  answer: DocumentAnswer; disabled: boolean; onCitation: (id: string) => void
}) {
  const citations = new Map<string, number>()
  for (const finding of answer.findings) {
    for (const reference of finding.citations) if (!citations.has(reference.id)) citations.set(reference.id, citations.size + 1)
  }
  return <div className="document-answer">
    <h2>文档回答</h2>
    {answer.findings.map((finding, index) => <div className="research-finding" key={index}>
      <p>{finding.text} <span>{finding.citations.map(({ id }) => {
        const evidence = answer.evidence.find((entry) => entry.id === id)
        return <button type="button" key={id} disabled={disabled} className="citation-button" title={evidence?.name}
          aria-label={`打开文档引用 ${citations.get(id)} ${evidence?.name ?? ''}`} onClick={() => onCitation(id)}>{citations.get(id)}</button>
      })}</span></p>
      {finding.citations.filter(({ quote }) => quote).map(({ id, quote }) => <blockquote key={id}>{quote}</blockquote>)}
    </div>)}
    {!!answer.unresolved.length && <div className="research-gaps"><h3>待核实</h3><ul>{answer.unresolved.map((gap, index) => <li key={index}>{gap}</li>)}</ul></div>}
    {answer.usage && <p className="doc-usage">Flash 用量 · {answer.usage.inputTokens.toLocaleString('zh-CN')} 输入 / {answer.usage.outputTokens.toLocaleString('zh-CN')} 输出 Token</p>}
  </div>
}
