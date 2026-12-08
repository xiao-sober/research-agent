import type { ConversationTurn } from '../shared/contracts'
import { searchOperators } from '../shared/linked-research'
import { edgeExcerpt, questionFocuses } from '../shared/long-question'

export const contextTurnLimit = 4

export function previousExchanges(turns: ConversationTurn[]) {
  return turns.map((turn) => {
    const focuses = questionFocuses(turn.query)
    const answer = (turn.kind === 'research' ? turn.answer?.findings : turn.findings)?.map(({ text }) => text).join('\n') ?? ''
    return {
      question: edgeExcerpt(turn.query, 1200), answer: edgeExcerpt(answer, 1400),
      ...(focuses.length ? { focuses, searchOperators: searchOperators(turn.query) } : {}),
    }
  })
}
