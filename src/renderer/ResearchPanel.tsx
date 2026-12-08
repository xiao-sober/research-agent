import { BookOpenText, ChevronDown, CircleAlert, FileSearch, LoaderCircle, Search } from 'lucide-react'
import { useId, useState } from 'react'
import { researchEvidenceGap, type ResearchRecord, type ResearchStatus, type ResearchStep } from '../shared/research'
import { hostname, issueLabel, showDate } from './presentation'
import { AnswerProgress } from './AnswerProgress'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/ui/collapsible'

export const researchStatusLabel: Record<ResearchStatus, string> = {
  running: '研究中', completed: '研究完成', partial: '部分完成', failed: '研究失败', cancelled: '已停止', interrupted: '上次运行中断',
}

function phase(step: ResearchStep | undefined) {
  if (!step) return '正在准备研究'
  if (step.kind === 'search') return '正在检索网页'
  if (step.kind === 'supplement') return '正在补搜证据'
  if (step.kind === 'read') return '正在查阅原文'
  return step.kind === 'write' ? '正在整理回答和引用' : 'Flash 正在评估资料'
}

function TimelineStep({ step }: { step: ResearchStep }) {
  const search = step.kind === 'search' || step.kind === 'supplement' ? step : undefined
  const read = step.kind === 'read' ? step : undefined
  const issue = search?.issue ?? read?.issue
  if (step.kind === 'plan' || step.kind === 'write') return <li className="research-step model-step">
    <FileSearch size={15} /><div><strong>{step.kind === 'write' ? '整理回答与引用' : `评估与调度 · 第 ${step.round} 轮`}</strong>
      {step.kind === 'plan' && step.issue && <p className="step-goal">本轮规划超时，使用已读证据继续整理。</p>}
    </div>
  </li>
  return <li className="research-step">
    {read ? <BookOpenText size={15} /> : <Search size={15} />}
    <div>
      <strong>{step.kind === 'supplement' ? '补搜缺口' : search ? '搜索网页' : '读取原文'}</strong>
      {search?.results && <small>{search.results.length} 条结果</small>}
      {read?.reused && <small>已读快照</small>}
      {read?.method === 'search-content' && <small>搜索索引正文</small>}
      {(read?.fetchAttempts ?? 0) > 1 && <small>已重试</small>}
      <p className="step-target">{search?.query ?? read?.title}</p>
      <p className="step-goal">{search?.goal ?? read?.goal}</p>
      {read?.fetchIssue && <p className="step-goal">已改用同页索引正文。直接抓取反馈：{issueLabel(read.fetchIssue)}</p>}
      {issue && <p className="step-error">{issueLabel(issue)}</p>}
    </div>
  </li>
}

interface Props {
  record: ResearchRecord
  preview?: string[]
  onCancel: () => void
  onCitation: (id: string) => void
}

export function ResearchPanel({ record, preview, onCancel, onCitation }: Props) {
  const running = record.status === 'running'
  const heading = useId()
  const [processOpen, setProcessOpen] = useState<boolean>()
  const sources = record.sources.filter((source) => source.passages.length)
  const showEvidenceGap = record.status === 'partial' && !record.issue && !sources.length && !record.answer?.findings.length
  const unresolved = showEvidenceGap ? [] : record.answer?.unresolved ?? []
  const numbers = new Map<string, number>()
  const sourceByPassage = new Map(sources.flatMap((source) => source.passages.map((passage) => [passage.id, source] as const)))
  for (const finding of record.answer?.findings ?? []) {
    for (const citation of finding.citations) if (!numbers.has(citation.id)) numbers.set(citation.id, numbers.size + 1)
  }
  const { usage } = record

  return <section className="research-result" aria-labelledby={heading}>
    <header className="research-header">
      <div>
        <h1 id={heading}>{running ? '研究进度' : '研究回答'}</h1>
      </div>
      <span className={`research-status ${record.status}`}><i />{researchStatusLabel[record.status]}</span>
    </header>
    {running && <div className="research-running" role="status">
      <LoaderCircle className="spinner" size={17} /><span>{phase(record.steps.at(-1))}</span>
      <button type="button" className="plain-button" onClick={onCancel}>停止研究</button>
    </div>}
    {record.issue && <div className="feedback error" role="alert"><CircleAlert size={16} /> {issueLabel(record.issue)}</div>}
    {running && !!preview?.length && <AnswerProgress findings={preview} />}
    {showEvidenceGap && <p className="research-empty">{researchEvidenceGap(record)}</p>}
    {!running && !record.answer?.findings.length && !!sources.length && <p className="research-empty">已保存读到的原文，可从下方打开。</p>}
    {record.answer?.findings.map((finding, index) => <div key={index} className="research-finding">
      <p>{finding.text} <span className="inline-citations">{finding.citations.map(({ id }) => {
        const number = numbers.get(id)
        return <button key={id} type="button" aria-label={`打开引用 ${number} ${sourceByPassage.get(id)?.title ?? ''}`}
          title={sourceByPassage.get(id)?.title} className="citation-button" onClick={() => onCitation(id)}>{number}</button>
      })}</span></p>
      {finding.citations.filter(({ quote }) => !!quote).map(({ id, quote }) => <blockquote key={id}>{quote}</blockquote>)}
    </div>)}
    {!!unresolved.length && <section className="research-gaps" aria-label="待核实事项">
      <h2>待核实</h2><ul>{unresolved.map((gap, index) => <li key={index}>{gap}</li>)}</ul>
    </section>}
    {!!sources.length && <section className="research-sources" aria-label="已读来源">
      <h2>已读来源 <span>{sources.length}</span></h2>
      <ul>{sources.map((source) => <li key={source.id}>
        <button type="button" className="research-source" onClick={() => onCitation(source.passages[0].id)}>
          <BookOpenText size={16} /><span><strong>{source.title}</strong><small>{hostname(source.url)}</small></span>
        </button>
      </li>)}</ul>
    </section>}
    <Collapsible className="research-process" open={processOpen ?? (running && !preview?.length)} onOpenChange={setProcessOpen}>
      <CollapsibleTrigger><ChevronDown size={16} /><strong>研究过程</strong><span>{record.steps.length} 步</span></CollapsibleTrigger>
      <CollapsibleContent>
        <div className="research-usage">
          <span>搜索 {usage.searchAttempts}</span><span>正文 {usage.fetchAttempts}</span><span>Flash {usage.flashAttempts}</span>
          {!!usage.reportedCalls && <span>Token {(usage.inputTokens + usage.outputTokens).toLocaleString('zh-CN')}</span>}
          {record.finishedAt && <time dateTime={record.finishedAt}>{showDate(record.finishedAt, true)}</time>}
        </div>
        <ol>{record.steps.map((step, index) => <TimelineStep key={index} step={step} />)}</ol>
      </CollapsibleContent>
    </Collapsible>
  </section>
}
