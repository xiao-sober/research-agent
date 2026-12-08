import { BookOpenText, ChevronDown, FileSearch, FileText, FolderOpen, History, LoaderCircle, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings2, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { HistoryEntry } from '../shared/contracts'
import { historyTitle } from './presentation'

interface Props {
  logo: string
  entries: HistoryEntry[]
  selected?: string
  disabled: boolean
  expanded: boolean
  collapsed: boolean
  narrow: boolean
  inLibrary: boolean
  configured: boolean
  hasMore: boolean
  loadingMore: boolean
  historyError: string
  onToggle: () => void
  onNew: () => void
  onOpen: (entry: HistoryEntry) => void
  onMore: () => void
  onLookup: () => void
  onLibrary: () => void
  onSettings: () => void
}

export const historyKinds = {
  search: { Icon: Search, label: '网页搜索', action: '重新查看搜索' },
  research: { Icon: FileSearch, label: '智能研究', action: '查看研究' },
  'document-answer': { Icon: FileText, label: '文档问答', action: '查看文档问答' },
  page: { Icon: BookOpenText, label: '网页正文', action: '查看已保存网页' },
}

export function HistorySidebar({ logo, entries, selected, disabled, expanded, collapsed, narrow, inLibrary, configured,
  hasMore, loadingMore, historyError, onToggle, onNew, onOpen, onMore, onLookup, onLibrary, onSettings }: Props) {
  const compact = collapsed && !narrow
  const toggle = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (narrow && expanded) toggle.current?.focus() }, [narrow, expanded])
  const Toggle = narrow ? X : compact ? PanelLeftOpen : PanelLeftClose
  const toggleLabel = narrow ? '关闭侧栏' : compact ? '展开侧栏' : '收起侧栏'
  return (
    <>
      {narrow && expanded && <button type="button" className="sidebar-scrim" aria-label="关闭历史侧栏" onClick={onToggle} />}
      <aside className={`sidebar${expanded ? ' expanded' : ''}${compact ? ' compact' : ''}`} aria-label="历史侧栏"
        inert={narrow && !expanded}>
        <div className="brand">
          <img className="brand-icon" src={logo} alt="" />
          <span className="sidebar-label">Research Agent</span>
          <button ref={toggle} className="icon-button sidebar-toggle-button" type="button" aria-label={toggleLabel} title={toggleLabel}
            aria-expanded={!compact} aria-controls="workspace-history" onClick={onToggle}><Toggle size={18} /></button>
        </div>
        <nav className="sidebar-nav" aria-label="工作区">
          <button className="new-search" type="button" aria-label="新建任务" title="新建任务" disabled={disabled} onClick={onNew}>
            <Plus size={18} /><span className="sidebar-label">新建任务</span>
          </button>
          <button className="sidebar-control" type="button" aria-label="搜索历史" title="搜索历史 · Ctrl + K" aria-keyshortcuts="Control+K"
            disabled={disabled} onClick={onLookup}><History size={17} /><span className="sidebar-label">搜索历史</span><kbd>Ctrl K</kbd></button>
          <button className="sidebar-control" type="button" aria-label="文档库" title="文档库" aria-pressed={inLibrary} disabled={disabled}
            onClick={onLibrary}><FolderOpen size={18} /><span className="sidebar-label">文档库</span></button>
        </nav>
        <section className="history" id="workspace-history" aria-labelledby="history-label" hidden={compact}>
          <h2 id="history-label">历史记录</h2>
          <div className="history-scroll" onScroll={({ currentTarget }) => {
            if (hasMore && !loadingMore && !historyError &&
              currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 80) onMore()
          }}>
            {entries.length === 0 && <p className="history-empty">暂无记录</p>}
            <ul className="history-list">
            {entries.map((entry) => {
              const name = historyTitle(entry)
              const { Icon, action } = historyKinds[entry.kind]
              return (
                <li key={entry.id}>
                  <button type="button" disabled={disabled} aria-current={entry.id === selected ? 'true' : undefined}
                    aria-label={`${action} ${name}`} title={name} onClick={() => onOpen(entry)}>
                    <Icon size={15} />
                    <span className="history-entry"><span>{name}</span></span>
                  </button>
                </li>
              )
            })}
            </ul>
            {historyError && <p className="history-error" role="alert">{historyError}</p>}
            {hasMore && <button type="button" className="text-button history-more" onClick={onMore} disabled={loadingMore}>
              {loadingMore ? <LoaderCircle size={14} className="spinner" /> : <ChevronDown size={14} />}
              {loadingMore ? '正在加载' : '加载更早记录'}
            </button>}
          </div>
        </section>
        <div className="sidebar-footer">
          <button className="sidebar-control" type="button" aria-label="设置" title="设置" data-configured={configured}
            disabled={disabled} onClick={onSettings}><Settings2 size={18} /><span className="sidebar-label">设置</span></button>
        </div>
      </aside>
    </>
  )
}
