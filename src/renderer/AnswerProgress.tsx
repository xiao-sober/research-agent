import { useLayoutEffect, useRef } from 'react'

export function AnswerProgress({ findings }: { findings: string[] }) {
  const tail = useRef<HTMLDivElement>(null)
  const previousEnd = useRef<number>(undefined)
  useLayoutEffect(() => {
    const marker = tail.current!
    const scroller = marker.closest<HTMLElement>('.results-scroll')!
    const below = marker.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom
    const end = below + scroller.scrollTop
    if (below > 0 && (previousEnd.current === undefined || previousEnd.current - scroller.scrollTop < 64)) {
      scroller.scrollTop += below + 8
    }
    previousEnd.current = end
  }, [findings])

  return <section className="answer-progress" aria-label="正在生成的回答">
    <p role="status">正在生成回答，引用核验后显示</p>
    {findings.map((text, index) => <p key={index} className="answer-preview">{text}</p>)}
    <div ref={tail} aria-hidden="true" />
  </section>
}
