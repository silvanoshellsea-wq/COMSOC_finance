import type { Entry } from './statementModel.js'

export function matchesLedgerEntry(entry: Pick<Entry, 'id' | 'person' | 'category' | 'items'>, event: string | undefined, query: string) {
  return [entry.id, entry.person, entry.category, event, ...entry.items.map(({ name }) => name)]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase())
}
