import type { DatabaseSync } from 'node:sqlite'
import type { ConversationKind, ConversationPage, ConversationTurn } from '../shared/contracts'

const tables = { research: 'researches', 'document-answer': 'document_answers' } as const

export class ConversationStore {
  constructor(private readonly db: DatabaseSync) {}

  root(kind: ConversationKind, id: string) {
    const row = this.db.prepare(`SELECT coalesce(thread_id, id) AS root FROM ${tables[kind]} WHERE id = ?`)
      .get(id) as { root: string } | undefined
    return row?.root
  }

  page<K extends ConversationKind>(kind: K, root: string, before?: string, size = 12): ConversationPage<K> {
    const table = tables[kind]
    const rows = this.db.prepare(`SELECT record_json FROM ${table}
      WHERE coalesce(thread_id, id) = $root AND ($before IS NULL OR rowid <
        (SELECT rowid FROM ${table} WHERE id = $before AND coalesce(thread_id, id) = $root))
      ORDER BY rowid DESC LIMIT $limit`).all({ root, before: before ?? null, limit: size + 1 }) as { record_json: string }[]
    return { turns: rows.slice(0, size).reverse().map(({ record_json }) => JSON.parse(record_json) as ConversationTurn<K>),
      hasMore: rows.length > size }
  }
}
