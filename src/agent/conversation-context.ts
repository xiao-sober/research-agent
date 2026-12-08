import type { ConversationTurn } from '../shared/contracts'

export const contextTurnLimit = 4

export function previousExchanges(turns: ConversationTurn[]) {
  return turns.map((turn) => ({
    question: turn.query.slice(0, 900),
    answer: (turn.kind === 'research' ? turn.answer?.findings : turn.findings)
      ?.map(({ text }) => text).join('\n').slice(0, 1400) ?? '',
  }))
}
