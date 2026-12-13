import { movements } from './statementModel'
import type { Entry } from './statementModel'

export function money(value: number) {
  return new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(value / 100)
}

export const value = (data: FormData, key: string) => String(data.get(key) ?? '').trim()

export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Singapore' }).format(new Date())

export const shortDate = (day: string) =>
  new Date(day + 'T00:00:00').toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })

// in adds to Cash/GCash, out takes from them, owed is recorded but not yet paid.
export function flow(entry: Entry) {
  if (entry.status !== 'Paid') return { tone: 'owed', sign: '' }
  const delta = movements(entry)
  const net = delta.Cash + delta.GCash
  return net > 0 ? { tone: 'in', sign: '+' } : net < 0 ? { tone: 'out', sign: '−' } : { tone: 'neutral', sign: '' }
}

const tones: Record<string, string> = { 'To Pay': 'owed', 'To Reimburse': 'owed', Settled: 'in', Reversed: 'out' }

export const statusTone = (status: string) => tones[status] ?? 'neutral'
