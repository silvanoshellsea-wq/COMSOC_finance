import type { RuntimeEnv, User } from './auth.js'
import { HttpError, json } from './http.js'
import { receiptFileLimit } from './receiptMetrics.js'
import { matchesLedgerEntry } from '../src/lib/ledgerSearch.js'
import { maxReceipts, stampCreator } from '../src/lib/statementModel.js'
import type { Entry, Statement } from '../src/lib/statementModel.js'

type StoredReceipt = { id: string; key: string; name: string; type: string; items: number[]; number?: string }
type StoredEntry = Omit<Entry, 'receipts'> & { receipts?: StoredReceipt[] }
type StoredStatement = Omit<Statement, 'entries'> & { entries: StoredEntry[] }
// Statements saved before multiple receipts held one receipt per entry.
type LegacyEntry = StoredEntry & { receipt?: Omit<StoredReceipt, 'id' | 'items'>; receiptItemIndexes?: number[] }
type RecordRow = { revision: number; data: string; deleted: number }

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const kinds = ['Income', 'Expense', 'Payment', 'Reimbursement', 'Transfer', 'Loan received', 'Loan issued',
  'Loan repayment received', 'Loan repayment paid', 'Adjustment in', 'Adjustment out']
const isId = (value: unknown) => typeof value === 'string' && uuid.test(value)
const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max
const integer = (value: number, min = 0, max = 999_999_999_999) => Number.isSafeInteger(value) && value >= min && value <= max
const account = (value: unknown) => value === 'Cash' || value === 'GCash'
const day = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
const unique = (ids: unknown[]) => new Set(ids).size === ids.length
const maxPrice = 9_999_999_999
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
const startsWith = (before: unknown[], after: unknown[]) => same(after.slice(0, before.length), before)
// Where an item is charged (event, category, allotted item) may change after posting.
const withoutPlans = (items: Entry['items']) => items.map(({ planId: _planId, eventId: _eventId, category: _category, ...item }) => item)

function load(data: string) {
  const statement = JSON.parse(data) as StoredStatement
  for (const entry of statement.entries as LegacyEntry[]) {
    if (!entry.receipt) continue
    entry.receipts = [{ id: entry.id, ...entry.receipt, items: entry.receiptItemIndexes ?? entry.items.map((_, index) => index) }]
    delete entry.receipt
    delete entry.receiptItemIndexes
  }
  return statement
}

// The item's event (its own or its transaction's) must exist and hold its category and allotted item.
function chargedValidly(data: StoredStatement, entry: StoredEntry, item: StoredEntry['items'][number]) {
  const eventId = item.eventId ?? entry.eventId
  const category = item.category ?? entry.category
  const event = data.events.find((row) => row.id === eventId)
  return (!eventId || Boolean(event?.categories.includes(category))) &&
    (!item.planId || Boolean(event?.plans.some((plan) => plan.id === item.planId && plan.category === category)))
}

function valid(data: StoredStatement, id: string) {
  try {
    if (data.id !== id || !text(data.name, 150) || !data.name.trim() || !text(data.year, 40) || !data.year.trim() ||
        !text(data.description, 250) || typeof data.archived !== 'boolean' ||
        !integer(data.opening.Cash) || !integer(data.opening.GCash) ||
        !Array.isArray(data.events) || !Array.isArray(data.entries) || !unique(data.events.map((event) => event.id)) ||
        !unique(data.entries.map((entry) => entry.id))) return false
    if (!data.events.every((event) => isId(event.id) && text(event.name, 120) && event.name.trim() &&
      (event.budget === null || integer(event.budget)) && Array.isArray(event.categories) &&
      event.categories.every((category) => text(category, 80) && category.trim()) && unique(event.categories) &&
      Array.isArray(event.plans) && unique(event.plans.map((plan) => plan.id)) && event.plans.every((plan) =>
        isId(plan.id) && event.categories.includes(plan.category) && text(plan.name, 150) && plan.name.trim() &&
        integer(plan.quantity, 1, 999) && integer(plan.price, 0, maxPrice) && typeof plan.cancelled === 'boolean') &&
      (event.budget === null || event.plans.reduce((sum, plan) =>
        sum + (plan.cancelled ? 0 : plan.quantity * plan.price), 0) <= event.budget))) return false
    if (!data.entries.every((entry) => {
      const event = data.events.find((row) => row.id === entry.eventId)
      return isId(entry.id) && day(entry.day) && kinds.includes(entry.kind) &&
        ['Paid', 'To Pay', 'To Reimburse'].includes(entry.status) &&
        (entry.kind === 'Expense' || entry.status === 'Paid') &&
        (entry.status === 'To Reimburse' ? entry.account === 'Personal Funds' : account(entry.account)) &&
        (!entry.eventId || Boolean(event?.categories.includes(entry.category))) &&
        text(entry.category, 500) && text(entry.person, 120) && entry.person.trim() && text(entry.notes, 500) &&
        Array.isArray(entry.items) && entry.items.length > 0 && entry.items.length <= 25 &&
        entry.items.every((item) => text(item.name, 150) && item.name.trim() && integer(item.quantity, 1, 999) &&
          integer(item.price, 1, maxPrice) && (item.account === undefined || (entry.kind === 'Expense' && entry.status === 'Paid' && account(item.account))) &&
          (item.eventId === undefined || text(item.eventId, 100)) && (item.category === undefined || text(item.category, 80)) &&
          chargedValidly(data, entry, item)) &&
        (!entry.settles || data.entries.some((row) => row.id === entry.settles && row.kind === 'Expense' && row.status !== 'Paid')) &&
        (!entry.reverses || data.entries.some((row) => row.id === entry.reverses && row.status === 'Paid' && !row.reverses)) &&
        (entry.review === undefined || entry.review === 'Verified' || entry.review === 'Flagged') &&
        (entry.createdBy === undefined || text(entry.createdBy, 100)) &&
        (entry.history === undefined || (Array.isArray(entry.history) && entry.history.length <= 200 && entry.history.every((event) =>
          text(event.id, 100) && text(event.at, 40) && text(event.detail, 500)))) &&
        (entry.receipts === undefined || (Array.isArray(entry.receipts) && entry.receipts.length <= maxReceipts &&
          unique(entry.receipts.map((receipt) => receipt.id)) && entry.receipts.every((receipt) => isId(receipt.id) &&
            (receipt.number === undefined || text(receipt.number, 60)) &&
            Array.isArray(receipt.items) && receipt.items.length > 0 && unique(receipt.items) &&
            receipt.items.every((position) => integer(position, 0, entry.items.length - 1)))))
    })) return false
    const entries = new Map(data.entries.map((entry) => [entry.id, entry]))
    const reversals = data.entries.flatMap((entry) => entry.reverses ? [entry.reverses] : [])
    const reversed = new Set(reversals)
    const payments = data.entries.flatMap((entry) => entry.settles && !reversed.has(entry.id) ? [entry.settles] : [])
    const amount = (entry: StoredEntry) => entry.items.reduce((sum, item) => sum + item.quantity * item.price, 0)
    if (!unique(reversals) || !unique(payments) || !data.entries.every((entry) => {
      if (entry.reverses) {
        const original = entries.get(entry.reverses)!
        return !entry.settles && entry.status === 'Paid' && entry.day >= original.day && Boolean(entry.notes.trim()) &&
          entry.kind === original.kind && entry.account === original.account && entry.eventId === original.eventId &&
          entry.category === original.category && same(withoutPlans(entry.items), withoutPlans(original.items))
      }
      if (entry.settles) {
        const obligation = entries.get(entry.settles)!
        return entry.kind === (obligation.status === 'To Reimburse' ? 'Reimbursement' : 'Payment') &&
          entry.eventId === obligation.eventId && entry.category === obligation.category &&
          entry.day >= obligation.day && amount(entry) === amount(obligation)
      }
      return entry.kind !== 'Payment' && entry.kind !== 'Reimbursement'
    })) return false
    return data.counts === undefined || (Array.isArray(data.counts) && data.counts.every((count) =>
      isId(count.id) && account(count.account) && day(count.day) && integer(count.expected, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) &&
      integer(count.actual) && text(count.notes, 500)))
  } catch {
    return false
  }
}

function canUpdate(next: StoredStatement, previous: StoredStatement, user: User) {
  // Posted amounts stay fixed; only the allotted-item link of an item may change.
  const posted = ({ person: _person, notes: _notes, history: _history, review: _review, receipts: _receipts, items, ...entry }: StoredEntry) =>
    ({ ...entry, items: withoutPlans(items) })
  const before = new Map(previous.entries.map((entry) => [entry.id, entry]))
  const after = new Map(next.entries.map((entry) => [entry.id, entry]))
  if (next.opening.Cash !== previous.opening.Cash || next.opening.GCash !== previous.opening.GCash ||
      !startsWith(previous.counts ?? [], next.counts ?? [])) return false
  if (!previous.entries.every((entry) => {
    const changed = after.get(entry.id)
    return changed && same(posted(changed), posted(entry)) && startsWith(entry.history ?? [], changed.history ?? [])
  })) return false
  // Only the Auditor verifies or flags, and never an entry they recorded.
  if (!next.entries.every((entry) => entry.review === before.get(entry.id)?.review ||
    (user.role === 'auditor' && entry.createdBy !== user.id))) return false
  if (!previous.archived) return true
  const frozen = ({ entries, events, counts }: StoredStatement) =>
    JSON.stringify({ entries: entries.map(({ receipts: _receipts, ...entry }) => entry), events, counts })
  return frozen(next) === frozen(previous)
}

function supported(file: File, bytes: Uint8Array) {
  const start = new TextDecoder().decode(bytes.subarray(0, 12))
  return (file.type === 'application/pdf' && start.startsWith('%PDF-')) ||
    (file.type === 'image/gif' && /^GIF8[79]a/.test(start)) ||
    (file.type === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
    (file.type === 'image/png' && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) ||
    (file.type === 'image/webp' && start.startsWith('RIFF') && start.slice(8) === 'WEBP')
}

export async function statementRoute(request: Request, env: RuntimeEnv, path: string, user: User) {
  if (!path.startsWith('/api/statements')) return null
  if (path === '/api/statements' && request.method === 'GET') {
    const rows = await env.DB.prepare('SELECT revision, data FROM financial_statements WHERE deleted = 0 ORDER BY rowid')
      .all<RecordRow>()
    return json(rows.results.map(({ revision, data }) => {
      const statement = load(data)
      return {
        revision,
        statement: {
          ...statement,
          entries: statement.entries.map(({ receipts, ...entry }) => ({
            ...entry, receipts: receipts?.map(({ id, name, type, items, number }) => ({ id, name, type, items, number })),
          })),
        },
      }
    }))
  }
  const [, , , id, entryId, receiptId, extra] = path.split('/')
  const searching = entryId === 'search' && receiptId === undefined
  const receiptPath = isId(entryId) && isId(receiptId)
  if (!isId(id) || extra !== undefined || (entryId !== undefined && !searching && !receiptPath)) return null
  const row = await env.DB.prepare('SELECT revision, data, deleted FROM financial_statements WHERE id = ?').bind(id).first<RecordRow>()
  const previous = row && !row.deleted ? load(row.data) : undefined
  if (searching && request.method === 'GET') {
    if (!previous) throw new HttpError(404, 'Statement not found.')
    const query = new URL(request.url).searchParams.get('q')?.trim().toLowerCase() ?? ''
    if (query.length > 120) throw new HttpError(400, 'Search text is too long.')
    const names = new Map(previous.events.map((event) => [event.id, event.name]))
    return json({ ids: previous.entries.filter((entry) => matchesLedgerEntry(entry, names.get(entry.eventId), query)).map(({ id }) => id) })
  }
  if (receiptPath && request.method === 'GET') {
    const receipt = previous?.entries.find((entry) => entry.id === entryId)?.receipts?.find((file) => file.id === receiptId)
    if (!receipt) throw new HttpError(404, 'Receipt not found.')
    const databaseFile = receipt.key.startsWith('d1:') ? await env.DB.prepare(
      'SELECT contents FROM statement_receipt_files WHERE object_key = ? AND statement_id = ?',
    ).bind(receipt.key, id).first<{ contents: number[] }>() : null
    const content = databaseFile ? Uint8Array.from(databaseFile.contents) : (await env.RECEIPTS?.get(receipt.key))?.body
    if (!content) throw new HttpError(404, 'Receipt not found.')
    return new Response(content, { headers: {
      'Content-Type': receipt.type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Disposition': 'attachment',
    } })
  }
  if (entryId !== undefined || request.method !== 'POST') return null
  if (row?.deleted) throw new HttpError(409, 'This statement was deleted.')
  const contentLength = Number(request.headers.get('Content-Length'))
  if (contentLength > 25 * 1024 * 1024) throw new HttpError(413, 'The update is too large. Attach fewer receipts at once.')
  let form: FormData
  try { form = await request.formData() } catch { throw new HttpError(400, 'Invalid statement update.') }
  const revision = Number(form.get('revision'))
  if (!integer(revision) || revision !== (row?.revision ?? 0)) throw new HttpError(409, 'The statement changed in another tab. Reload before saving.')
  if (form.get('delete') === 'yes') {
    const [result] = await env.DB.batch([
      env.DB.prepare('UPDATE financial_statements SET deleted = 1, revision = revision + 1, updated_by = ? WHERE id = ? AND revision = ?')
        .bind(user.id, id, revision),
      // Frees receipt storage only when the statement row above was actually marked deleted.
      env.DB.prepare(`DELETE FROM statement_receipt_files WHERE statement_id = ?
        AND EXISTS (SELECT 1 FROM financial_statements WHERE id = ? AND deleted = 1)`).bind(id, id),
    ])
    if (!result.meta.changes) throw new HttpError(409, 'The statement changed in another tab.')
    const stored = await env.RECEIPTS?.list({ prefix: 'statements/' + id + '/' })
    if (stored?.objects.length) await env.RECEIPTS?.delete(stored.objects.map(({ key }) => key))
    return json({ revision: revision + 1 })
  }
  const payload = form.get('statement')
  if (typeof payload !== 'string' || new TextEncoder().encode(payload).byteLength > 500_000) throw new HttpError(413, 'The statement is too large.')
  let data: StoredStatement
  try { data = JSON.parse(payload) } catch { throw new HttpError(400, 'Invalid statement data.') }
  if (!valid(data, id)) throw new HttpError(400, 'Check the statement fields and amounts.')
  data = stampCreator(data, previous, user.id)
  if (previous && !canUpdate(data, previous, user)) {
    throw new HttpError(403, 'Your role cannot make this change or the update rewrites posted entries.')
  }
  const previousEntries = new Map(previous?.entries.map((entry) => [entry.id, entry]))
  const uploads: { key: string; buffer: ArrayBuffer }[] = []
  const inDatabase = env.D1_RECEIPTS === 'enabled'
  const fileLimit = inDatabase ? receiptFileLimit : 5 * 1024 * 1024
  for (const entry of data.entries) {
    // Saved receipts never change; only new ones that arrive with a file are added.
    const kept = previousEntries.get(entry.id)?.receipts ?? []
    const receipts = [...kept]
    for (const { id: receiptId, items, number } of entry.receipts ?? []) {
      const file = form.get('receipt:' + entry.id + ':' + receiptId)
      if (kept.some((receipt) => receipt.id === receiptId) || !(file instanceof File)) continue
      if (!inDatabase && !env.RECEIPTS) throw new HttpError(403, 'Receipt uploads are disabled for this installation.')
      if (!file.size || file.size > fileLimit || !text(file.name, 255)) {
        throw new HttpError(400, inDatabase ? 'Choose a receipt of 1 MB or less.' : 'Choose a receipt under 5 MB.')
      }
      const buffer = await file.arrayBuffer()
      if (!supported(file, new Uint8Array(buffer))) throw new HttpError(415, 'Choose a supported image or PDF.')
      const key = (inDatabase ? 'd1:' : 'statements/' + id + '/') + crypto.randomUUID()
      receipts.push({ id: receiptId, key, name: file.name, type: file.type, items, number: number?.trim() || undefined })
      uploads.push({ key, buffer })
    }
    if (receipts.length > maxReceipts) throw new HttpError(400, 'Attach up to ' + maxReceipts + ' receipts per transaction.')
    if (receipts.length) entry.receipts = receipts
    else delete entry.receipts
  }
  const update = row
    ? env.DB.prepare(`UPDATE financial_statements SET data = ?, revision = revision + 1, updated_by = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND revision = ? AND deleted = 0`).bind(JSON.stringify(data), user.id, id, revision)
    : env.DB.prepare('INSERT INTO financial_statements (id, revision, data, updated_by) VALUES (?, 1, ?, ?) ON CONFLICT(id) DO NOTHING')
      .bind(id, JSON.stringify(data), user.id)

  if (inDatabase) {
    // D1 batches roll back the statement update if the file or quota check fails.
    try {
      const results = await env.DB.batch([update, ...uploads.map(({ key, buffer }) =>
        env.DB.prepare(`INSERT INTO statement_receipt_files (object_key, statement_id, contents)
          SELECT ?, ?, ? WHERE changes() > 0`).bind(key, id, buffer),
      )])
      if (!results[0].meta.changes) throw new HttpError(409, 'The statement changed in another tab. Reload before saving.')
      return json({ revision: revision + 1 })
    } catch (error) {
      if (/Receipt storage quota reached/.test(String(error))) throw new HttpError(409, 'The receipt storage limit has been reached.')
      throw error
    }
  }
  try {
    for (const { key, buffer } of uploads) await env.RECEIPTS?.put(key, buffer)
    const updated = await update.run()
    if (!updated.meta.changes) throw new HttpError(409, 'The statement changed in another tab. Reload before saving.')
  } catch (error) {
    await Promise.allSettled(uploads.map(({ key }) => env.RECEIPTS?.delete(key)))
    throw error
  }
  return json({ revision: revision + 1 })
}
