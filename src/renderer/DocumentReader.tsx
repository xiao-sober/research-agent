import { ChevronLeft, ChevronRight, Focus, ScanText, Image as ImageIcon, List } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DocumentPage, OcrState } from '../shared/documents'
import { issueLabel, request } from './presentation'

const statusLabel: Record<OcrState, string> = {
  running: 'OCR 已提交', completed: 'OCR 已完成', partial: 'OCR 输出截断', failed: 'OCR 失败', unknown: '远端结果未知，可能已计费',
}
export type DocumentLocator = { startLine: number; endLine: number }

interface Props {
  page: DocumentPage
  locator?: DocumentLocator
  disabled: boolean
  indexing: boolean
  onOpen: (id: string, page: number) => void
  onOcr: () => void
  onStop: () => void
}

export function DocumentReader({ page, locator, disabled, indexing, onOpen, onOcr, onStop }: Props) {
  const { id, name, format, pages } = page.document
  const visual = format === 'pdf' || format === 'image'
  const [display, setDisplay] = useState<'text' | 'original'>(() => visual && !page.text && !locator ? 'original' : 'text')
  const [preview, setPreview] = useState<string>()
  const [previewError, setPreviewError] = useState('')
  const lines = page.text.split('\n')
  const sliceSize = 240
  const [offset, setOffset] = useState(() => Math.max(0, (locator?.startLine ?? 1) - 36))
  const passage = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!passage.current) return
    const compact = window.matchMedia('(max-width: 960px)')
    function reveal() { passage.current?.scrollIntoView({ block: 'center', behavior: 'instant' }) }
    const frame = requestAnimationFrame(reveal)
    compact.addEventListener('change', reveal)
    return () => {
      cancelAnimationFrame(frame)
      compact.removeEventListener('change', reveal)
    }
  }, [display, offset])
  useEffect(() => {
    if (display !== 'original') return
    let active = true
    void request(() => window.desktop.documents.preview(id, page.page)).then((result) => {
      if (!active) return
      if (result.ok) setPreview(result.data)
      else setPreviewError(issueLabel(result.issue))
    })
    return () => { active = false }
  }, [display, id, page.page])

  return <article className="document-reader" aria-labelledby="document-reader-heading">
    <header className="doc-reader-heading">
      <div><h2 id="document-reader-heading">{name}</h2>
        <p>{visual ? `第 ${page.page} / ${pages} 页` : '本地文本'}
          {locator && <span className="doc-locus">第 {locator.startLine}{locator.startLine !== locator.endLine ? `–${locator.endLine}` : ''} 行</span>}
          {page.isHistorical && <span className="doc-locus">引用时的版本</span>}
        </p>
      </div>
      {format === 'pdf' && <nav aria-label="PDF 页码">
        <button className="icon-button" type="button" aria-label="上一页" disabled={disabled || page.page <= 1} onClick={() => onOpen(id, page.page - 1)}><ChevronLeft size={18} /></button>
        <button className="icon-button" type="button" aria-label="下一页" disabled={disabled || page.page >= pages} onClick={() => onOpen(id, page.page + 1)}><ChevronRight size={18} /></button>
      </nav>}
    </header>
    {visual && <div className="doc-reader-actions">
      <div className="doc-view-switch" aria-label="页面视图">
        <button type="button" className="text-button" aria-pressed={display === 'text'} onClick={() => setDisplay('text')}><List size={15} /> 提取文本</button>
        <button type="button" className="text-button" aria-pressed={display === 'original'} onClick={() => setDisplay('original')}><ImageIcon size={15} /> 原页图像</button>
      </div>
      {indexing ? <button type="button" className="plain-button" onClick={onStop}>停止 OCR</button>
        : <button type="button" className="plain-button" disabled={disabled} onClick={onOcr}><ScanText size={16} /> {page.lastOcr ? '重新 OCR 识别' : 'OCR 识别本页'}</button>}
    </div>}
    {page.lastOcr && <div className={`doc-ocr-info ${page.lastOcr.status}`} role="status">
      {statusLabel[page.lastOcr.status]}
      {page.lastOcr.pagesBilled !== undefined && <span>识别页数 {page.lastOcr.pagesBilled}</span>}
      {page.lastOcr.issue && <span>{issueLabel(page.lastOcr.issue)}</span>}
    </div>}
    {display === 'original' ? <div className="document-preview">
      {preview ? <img src={preview} alt={`${name} 第 ${page.page} 页原图`} />
        : previewError ? <p role="alert">{previewError}</p> : <p role="status">正在生成本机预览…</p>}
    </div> : page.text ? <div className="doc-text" aria-label="文档原文">
      <div className="doc-text-meta"><span>{page.source === 'ocr' ? 'OCR 文本' : '本地提取文本'}</span>
        {locator && <button type="button" className="text-button" onClick={() => {
          setOffset(Math.max(0, locator.startLine - 36))
          requestAnimationFrame(() => passage.current?.scrollIntoView({ block: 'center' }))
        }}><Focus size={14} /> 定位引用</button>}
      </div>
      {offset > 0 && <button className="text-button line-more" type="button" onClick={() => setOffset(Math.max(0, offset - sliceSize))}>查看前面的行</button>}
      <pre>{lines.slice(offset, offset + sliceSize).map((text, index) => {
        const line = offset + index + 1
        const marked = locator && line >= locator.startLine && line <= locator.endLine
        return <span className={`doc-line${marked ? ' marked' : ''}`} data-document-line={line} key={line}
          ref={line === locator?.startLine ? passage : undefined}><small aria-hidden="true">{line}</small><span>{text || ' '}</span></span>
      })}</pre>
      {offset + sliceSize < lines.length && <button className="text-button line-more" type="button" onClick={() => setOffset(offset + sliceSize)}>查看后续行</button>}
    </div> : <div className="document-empty"><ScanText size={24} />
      <p>{page.lastOcr?.status === 'completed' ? 'OCR 已完成，本页未检出文字。' : visual ? '本页暂无可检索的文字，可以发起 OCR。' : '此文档没有文字。'}</p>
    </div>}
  </article>
}
