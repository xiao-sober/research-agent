import { ArrowUp, BookOpenText, FileSearch, FileText, Link2, LoaderCircle, Maximize2, Minimize2, Plus, Search, WandSparkles, X } from 'lucide-react'
import { useState, type FormEvent, type RefObject } from 'react'
import { QUERY_LIMIT } from '../shared/contracts'
import type { LocalDocument } from '../shared/documents'
import { RESEARCH_LIMIT } from '../shared/research'
import { taskLabels, type TaskKind, type TaskMode } from './task-routing'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select'

const icons = { search: Search, research: FileSearch, read: Link2, 'document-ask': BookOpenText, 'document-search': FileText }
const kinds = Object.keys(taskLabels) as TaskKind[]
const automaticTaskLabels: Record<TaskKind, string> = {
  search: '搜网页', research: '研究', read: '读链接', 'document-ask': '问文档', 'document-search': '搜文档',
}

interface Props {
  field: RefObject<HTMLTextAreaElement | null>
  value: string
  mode: TaskMode
  task: TaskKind
  taskInput: string
  attachments: LocalDocument[]
  allDocuments: boolean
  invalid: boolean
  busy: boolean
  importing: boolean
  continuing: boolean
  onChange: (value: string) => void
  onMode: (mode: TaskMode) => void
  onAttach: () => void
  onDropFiles: (files: File[]) => void
  onOpenFile: (file: LocalDocument) => void
  onRemove: (file: LocalDocument) => void
  onAllDocuments: (all: boolean) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

export function TaskComposer({ field, value, mode, task, taskInput, attachments, allDocuments, invalid, busy,
  importing, continuing, onChange, onMode, onAttach, onDropFiles, onOpenFile, onRemove, onAllDocuments, onSubmit }: Props) {
  const [dragging, setDragging] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const Icon = icons[task]
  const length = [...taskInput].length
  const limit = task === 'search' ? QUERY_LIMIT : task === 'document-search' ? 200 : RESEARCH_LIMIT
  const overLimit = task !== 'read' && length > limit
  const documentTask = task === 'document-ask' || task === 'document-search'
  const hasInput = Boolean(value.trim() || attachments.length || allDocuments)
  const automaticLabel = hasInput ? `自动·${automaticTaskLabels[task]}` : '自动识别'
  const taskDescription = mode === 'auto' ? hasInput ? `自动识别为${taskLabels[task]}` : '自动识别' : taskLabels[mode]
  const button = !value.trim() && attachments.length ? '阅读文档' : ({
    search: '搜索', research: '开始研究', read: '读取', 'document-ask': '提问', 'document-search': '检索',
  } as const)[task]

  return <form className="task-composer" onSubmit={(event) => {
    if (value.trim() && !overLimit && !busy) setExpanded(false)
    onSubmit(event)
  }} aria-label="统一任务入口">
    <div className={`task-box${invalid || overLimit ? ' invalid' : ''}${expanded ? ' expanded' : ''}`} onDragOver={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = busy ? 'none' : 'copy'
      setDragging(!busy)
    }} onDragLeave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
    }} onDrop={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      setDragging(false)
      if (!busy && event.dataTransfer.files.length) onDropFiles(Array.from(event.dataTransfer.files))
    }}>
      {dragging && !busy && <div className="file-drop-preview" role="status"><FileText size={20} /> 松开以添加文件</div>}
      <label className="visually-hidden" htmlFor="task-input">搜索或提问</label>
      <textarea id="task-input" ref={field} value={value} disabled={busy} aria-invalid={invalid || overLimit}
        aria-describedby={documentTask ? 'task-scope' : 'task-type-status'}
        placeholder={continuing ? '在当前对话里继续提问' : '搜网页、粘贴链接，或提出一个问题'}
        rows={2} spellCheck={false} onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && expanded) setExpanded(false)
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          event.preventDefault()
          event.currentTarget.form?.requestSubmit()
        }} />
      {!!attachments.length && <ul className="task-attachments" aria-label="本次使用的文件">
        {attachments.map((file) => <li key={file.id} className="task-attachment">
          <button type="button" className="attachment-name" disabled={busy} onClick={() => onOpenFile(file)}
            aria-label={`阅读附件 ${file.name}`} title={file.name}><FileText size={15} /><span>{file.name}</span></button>
          <button type="button" className="attachment-remove" disabled={busy} onClick={() => onRemove(file)}
            aria-label={`移除附件 ${file.name}`} title="从本次任务移除"><X size={15} /></button>
        </li>)}
      </ul>}
      <div className="task-actions">
        <div className="task-tools">
          <button type="button" className="icon-button task-attach" aria-label="添加文件" title="添加文件" disabled={busy} onClick={onAttach}>
            {importing ? <LoaderCircle size={17} className="spinner" /> : <Plus size={20} />}
          </button>
          <Select value={mode} disabled={busy} onValueChange={(next) => onMode(next as TaskMode)}>
            <SelectTrigger aria-label="任务类型" aria-describedby="task-type-status" title={taskDescription}>
              <Icon size={15} aria-hidden="true" />
              <SelectValue>{mode === 'auto' ? automaticLabel : taskLabels[mode]}</SelectValue>
            </SelectTrigger>
            <SelectContent aria-label="任务类型选项">
              <SelectItem value="auto"><WandSparkles size={16} aria-hidden="true" />自动识别</SelectItem>
              {kinds.map((kind) => {
                const KindIcon = icons[kind]
                return <SelectItem key={kind} value={kind}><KindIcon size={16} aria-hidden="true" />{taskLabels[kind]}</SelectItem>
              })}
            </SelectContent>
          </Select>
        </div>
        <div className="task-submit">
          {task !== 'read' && (expanded || (value && (task === 'search' || overLimit || length >= 800))) &&
            <span className="query-count" aria-label={`${length} 个字符，上限 ${limit}`}>{length.toLocaleString('zh-CN')}/{limit.toLocaleString('zh-CN')}</span>}
          <button type="button" className="icon-button task-expand" aria-label={expanded ? '收起输入区' : '展开输入区'}
            title={expanded ? '收起输入区' : '展开输入区'} aria-expanded={expanded} aria-controls="task-input" disabled={busy}
            onClick={() => { setExpanded(!expanded); field.current?.focus() }}>
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button type="submit" className="primary-button task-send" aria-label={button} title={button}
            disabled={busy || (!value.trim() && !attachments.length)}><ArrowUp size={20} /></button>
        </div>
      </div>
    </div>
    <span className="visually-hidden" id="task-type-status" aria-live="polite">{taskDescription}</span>
    {documentTask && <div className="task-scope" id="task-scope">
      {task === 'document-ask' && !attachments.length ? <label>
        <input type="checkbox" checked={allDocuments} disabled={busy} onChange={(event) => onAllDocuments(event.target.checked)} />
        使用全部文档
      </label> : <span>{attachments.length ? `范围 · ${attachments.length} 份已选文件` : '范围 · 全部文档'}</span>}
      {task === 'document-ask' && <span>仅匹配的文本片段会发送给 DeepSeek Flash</span>}
    </div>}
  </form>
}
