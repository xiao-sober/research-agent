import { ArrowUpRight, BookOpenText, FileWarning, LoaderCircle, RotateCw, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { webUrl, type Issue, type Snapshot } from '../shared/contracts'
import { hostname, issueLabel, showDate } from './presentation'

type Locator = { startLine: number; endLine: number; text: string }
type PositionedNode = { tagName?: string; properties?: Record<string, unknown>; children?: PositionedNode[];
  position?: { start: { line: number }; end: { line: number } } }
const blockTags = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'li', 'tr'])

function highlight(locator: Locator) {
  return () => (tree: PositionedNode) => {
    function mark(node: PositionedNode) {
      const position = node.position
      if (position && node.properties && node.tagName && blockTags.has(node.tagName) &&
        position.start.line <= locator.endLine && position.end.line >= locator.startLine) {
        node.properties.dataCitationPassage = 'true'
        return
      }
      node.children?.forEach(mark)
    }
    mark(tree)
  }
}

export type ReaderState = { status: 'loading'; url: string; title?: string } |
  { status: 'error'; url: string; issue: Issue } |
  { status: 'ready'; url: string; record: Snapshot; cached: boolean; locator?: Locator }

interface Props {
  reader: ReaderState
  busy: boolean
  onClose: () => void
  onCancel: () => void
  onRefresh: (url: string) => void
  onSettings: () => void
  onOpenExternal: (url: string) => void
}

export default function Reader({ reader, busy, onClose, onCancel, onRefresh, onSettings, onOpenExternal }: Props) {
  const scroll = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    title.current?.focus()
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus() }
  }, [])
  const locator = reader.status === 'ready' ? reader.locator : undefined
  useEffect(() => {
    scroll.current?.scrollTo(0, 0)
    if (locator) {
      const position = scroll.current?.querySelector('[data-citation-passage]')
      const fallback = scroll.current?.querySelector<HTMLDetailsElement>('[data-citation-fallback]')
      if (fallback && !position) fallback.open = true
      const passage = position ?? fallback
      passage?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    }
  }, [reader, locator])

  function close(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (reader.status === 'loading') onCancel()
      else onClose()
    }
  }

  return (
    <>
      <button className="reader-scrim" type="button" aria-label="关闭正文面板"
        onClick={reader.status === 'loading' ? onCancel : onClose} />
      <aside className="reader" aria-labelledby="reader-title" onKeyDown={close}>
        <div className="reader-bar">
          <h2 id="reader-title" tabIndex={-1} ref={title}><BookOpenText size={17} /> 网页正文
            {locator && <span className="citation-location">第 {locator.startLine}{locator.startLine === locator.endLine ? '' : `–${locator.endLine}`} 行</span>}
          </h2>
          <button type="button" aria-label="关闭正文" className="icon-button" onClick={reader.status === 'loading' ? onCancel : onClose}><X size={19} /></button>
        </div>
        <div className="reader-scroll" ref={scroll}>
          {reader.status === 'loading' && <div className="center-state" role="status">
            <LoaderCircle className="spinner" size={24} /><h3>正在读取正文</h3><p>{reader.title || hostname(reader.url)}</p>
            <button type="button" className="plain-button" onClick={onCancel}>停止读取</button>
          </div>}
          {reader.status === 'error' && <div className="center-state" role="alert">
            <FileWarning size={24} /><h3>正文未取得</h3><p>{issueLabel(reader.issue)}</p>
            <div className="reader-actions">
              {reader.issue.code === 'authentication'
                ? <button className="plain-button" type="button" onClick={onSettings}>更新 API Key</button>
                : <button className="plain-button" type="button" disabled={busy} onClick={() => onRefresh(reader.url)}>重试</button>}
              <button className="plain-button" type="button" onClick={() => onOpenExternal(reader.url)}>打开原网页 <ArrowUpRight size={15} /></button>
            </div>
          </div>}
          {reader.status === 'ready' && <article className="reader-article">
            <header className="article-header">
              <div className="article-source"><span>{hostname(reader.url)}</span><span>{reader.cached ? '本地快照' : '已保存'}</span></div>
              <h3>{reader.record.title || hostname(reader.url)}</h3>
              <div className="article-meta">
                <time dateTime={reader.record.createdAt}>{showDate(reader.record.createdAt, true)}</time>
                <div className="reader-actions">
                  {!locator && <button type="button" className="text-button" disabled={busy} onClick={() => onRefresh(reader.url)} title="重新抓取"><RotateCw size={14} /> 重新抓取</button>}
                  <button type="button" className="text-button" onClick={() => onOpenExternal(reader.url)}>原网页 <ArrowUpRight size={14} /></button>
                </div>
              </div>
            </header>
            {locator && <details className="citation-fallback" data-citation-fallback><summary>查看定位片段的原始文本</summary><pre>{locator.text}</pre></details>}
            <div className="markdown">
              <Markdown skipHtml remarkPlugins={[remarkGfm]} rehypePlugins={locator ? [highlight(locator)] : []} components={{
                a: ({ href, children }) => {
                  const link = href ? webUrl(href, reader.url) : undefined
                  return link ? <a href={link.href} onClick={(event) => { event.preventDefault(); onOpenExternal(link.href) }}>{children}</a> : <span>{children}</span>
                },
                img: ({ alt }) => alt ? <span className="image-description">{alt}</span> : null,
              }}>{reader.record.markdown}</Markdown>
            </div>
          </article>}
        </div>
      </aside>
    </>
  )
}
