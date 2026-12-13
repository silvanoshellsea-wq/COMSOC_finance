import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { api, money } from './api'
import type { User } from './api'
import { matchesLedgerEntry } from './ledgerSearch'
import { downloadCsv } from './csv'
import StatementDialog from './StatementDialog'
import { prepareReceipt, receiptTypes } from './receiptImage'
import { accounts, amount, finance, kinds, ledger, maxReceipts, movements, parseMoney, postEntry, receiptItems } from './statementModel'
import type { Account, Entry, Kind, Receipt, ReceiptFile, Statement, Status } from './statementModel'

export type Change = (update: (statement: Statement) => Statement) => void
const blank = () => ({ id: crypto.randomUUID(), name: '', quantity: '1', price: '', planId: '', account: '' as Account | '' })
export const value = (data: FormData, key: string) => String(data.get(key) ?? '').trim()
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Singapore' }).format(new Date())
const columns = ['Transaction Date', 'Transaction ID', 'Event Name', 'Item / Material Name', 'Expense Category',
  'Quantity', 'Unit Price (PHP)', 'Total Amount (PHP)', 'Transaction Type', 'Payment Account', 'Payment Status', 'Person in Charge', 'Receipt', 'Notes']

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

// Peso amounts and plain numbers line up on the right; numeric names other columns that hold them.
const isNumber = (cell: ReactNode) => typeof cell === 'number' || (typeof cell === 'string' && /^[-−+]?₱/.test(cell))

// open makes the whole row clickable. Keyboard users still reach it through a button inside the row.
// phone, when given, lists the only columns shown on phones.
export function Sheet({ title, columns, rows, numeric = [], phone }: {
  title: string; columns: string[]; rows: { id: string; cells: ReactNode[]; open?: () => void }[]; numeric?: string[]; phone?: string[]
}) {
  const right = columns.map((column, index) => numeric.includes(column) || (rows.length > 0 && isNumber(rows[0].cells[index])))
  const cellClass = (index: number) => [right[index] && 'num', phone && !phone.includes(columns[index]) && 'demo-phone-hide']
    .filter(Boolean).join(' ') || undefined
  return <div className="demo-sheet" tabIndex={0} role="region" aria-label={title}>
    <table><caption className="sr-only">{title}</caption>
      <thead><tr>{columns.map((column, index) => <th key={column} scope="col" className={cellClass(index)}>{column}</th>)}</tr></thead>
      <tbody>{rows.length ? rows.map(({ id, cells, open }) => <tr key={id} className={open ? 'demo-row-link' : undefined}
        onClick={open && ((event) => {
          // Buttons and links inside the row keep their own action.
          if (!(event.target as HTMLElement).closest('button, a, input, select, label, summary')) open()
        })}>{cells.map((cell, index) => <td key={columns[index]} data-label={columns[index]} className={cellClass(index)}>{cell}</td>)}</tr>)
        : <tr><td colSpan={columns.length}>No matching records.</td></tr>}</tbody>
    </table>
  </div>
}

export function ReceiptPreview({ file }: { file: ReceiptFile }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl: string | undefined
    setUrl('')
    setError(false)
    async function load() {
      try {
        let blob: Blob
        if (file instanceof File) blob = file
        else {
          const response = await fetch(file.url, { signal: controller.signal })
          if (!response.ok) throw new Error('Receipt unavailable.')
          blob = await response.blob()
        }
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      } catch {
        if (!controller.signal.aborted) setError(true)
      }
    }
    void load()
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file])
  return <div className="demo-receipt">
    {error && <p className="demo-error" role="alert">The receipt could not be loaded.</p>}
    {url && (file.type === 'application/pdf'
      ? <iframe title={file.name} src={url} />
      : <img src={url} alt={'Receipt preview: ' + file.name} />)}
  </div>
}

export const receiptLabel = (receipt: Pick<Receipt, 'number'>, index: number) =>
  receipt.number ? 'No. ' + receipt.number : 'Receipt ' + (index + 1)

// Shows the receipt's label; the photo or PDF opens in a pop-up only when clicked.
export function ReceiptButton({ file, label }: { file: ReceiptFile; label: string }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="demo-link demo-receipt-link" aria-haspopup="dialog" title={label} onClick={() => setOpen(true)}>
      <span aria-hidden="true">🧾</span> {label}
    </button>
    {open && <StatementDialog title={label} close={() => setOpen(false)}>{() => <ReceiptPreview file={file} />}</StatementDialog>}
  </>
}

export function ReceiptItems({ entry, receipt }: { entry: Entry; receipt: Receipt }) {
  return <Sheet title="Items linked to receipt" columns={['Item', 'Quantity', 'Unit Price', 'Amount']}
    rows={receiptItems(entry, receipt).map((item, index) => ({
      id: String(index), cells: [item.name, item.quantity, money(item.price), money(item.quantity * item.price)],
    }))} />
}

export const receiptNames = (entry: Entry) => entry.receipts?.map(receiptLabel).join(' / ') ?? ''

const fileAccept = receiptTypes.join(',')
// skip: keys of the items this receipt does not cover.
type ReceiptDraft = { id: string; file: File; skip: string[]; number: string }
const toReceipts = (drafts: ReceiptDraft[], keys: string[]): Receipt[] => drafts.map(({ id, file, skip, number }) =>
  ({ id, file, number: number.trim() || undefined, items: keys.flatMap((key, index) => skip.includes(key) ? [] : [index]) }))

function ReceiptPicker({ items, drafts, setDrafts, room, receiptLimit, onError, onBusy }: {
  items: { key: string; label: string }[]; drafts: ReceiptDraft[]; setDrafts: (update: (drafts: ReceiptDraft[]) => ReceiptDraft[]) => void
  room: number; receiptLimit: number; onError: (message: string) => void; onBusy: (busy: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const left = room - drafts.length
  return <div className="demo-span grid gap-3">
    {left > 0 && <label>Receipt photos or PDFs ({left} more allowed)<input type="file" multiple accept={fileAccept} disabled={busy} onChange={async (e) => {
      const input = e.currentTarget
      const chosen = [...(input.files ?? [])]
      input.value = ''
      onError('')
      if (!chosen.length) return
      if (chosen.length > left) { onError('Choose up to ' + left + ' more receipts for this transaction.'); return }
      setBusy(true)
      onBusy(true)
      try {
        const prepared: ReceiptDraft[] = []
        for (const file of chosen) prepared.push({ id: crypto.randomUUID(), file: await prepareReceipt(file, receiptLimit), skip: [], number: '' })
        setDrafts((current) => [...current, ...prepared])
      } catch (failure) { onError((failure as Error).message) }
      finally { setBusy(false); onBusy(false) }
    }} /></label>}
    {busy && <p role="status">Preparing photos…</p>}
    {drafts.map((draft, index) => <div className="demo-item grid gap-3" key={draft.id}>
      <div className="demo-receipt-head">
        <ReceiptButton file={draft.file} label={'Preview receipt ' + (index + 1)} />
        <label>Receipt number<input value={draft.number} maxLength={60} placeholder="e.g. 004512" onChange={(e) => {
          const number = e.target.value
          setDrafts((current) => current.map((row) => row.id === draft.id ? { ...row, number } : row))
        }} /></label>
      </div>
      <fieldset className="demo-receipt-items">
        <legend>Items covered by receipt {index + 1}</legend>
        {items.map((item) => <label key={item.key}>
          <input type="checkbox" checked={!draft.skip.includes(item.key)} onChange={(e) => {
            const checked = e.target.checked
            setDrafts((current) => current.map((row) => row.id === draft.id
              ? { ...row, skip: checked ? row.skip.filter((key) => key !== item.key) : [...row.skip, item.key] } : row))
          }} />{item.label}
        </label>)}
      </fieldset>
      <button type="button" className="demo-link" onClick={() => setDrafts((current) => current.filter((row) => row.id !== draft.id))}>Remove receipt {index + 1}</button>
    </div>)}
  </div>
}

function AttachReceipts({ entry, change, receiptLimit }: { entry: Entry; change: Change; receiptLimit: number }) {
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<ReceiptDraft[]>([])
  const [busy, setBusy] = useState(false)
  const keys = entry.items.map((_, index) => String(index))

  function attach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const receipts = toReceipts(drafts, keys)
    if (!receipts.length || busy) { setError('Choose a receipt file.'); return }
    if (receipts.some(({ items }) => !items.length)) { setError('Select at least one item covered by each receipt.'); return }
    change((current) => ({
      ...current,
      entries: current.entries.map((row) => row.id === entry.id
        ? { ...row, receipts: [...(row.receipts ?? []), ...receipts].slice(0, maxReceipts) } : row),
    }))
    setDrafts([])
  }

  return <form className="demo-item grid gap-3" onSubmit={attach}>
    <h3 className="font-semibold">Add receipts</h3>
    <ReceiptPicker items={entry.items.map((item, index) => ({ key: keys[index], label: item.name }))} drafts={drafts} setDrafts={setDrafts}
      room={maxReceipts - (entry.receipts?.length ?? 0)} receiptLimit={receiptLimit} onError={setError} onBusy={setBusy} />
    {error && <p className="demo-error" role="alert">{error}</p>}
    <button className="demo-primary" type="submit" disabled={busy || !drafts.length}>
      {drafts.length > 1 ? 'Attach ' + drafts.length + ' receipts' : 'Attach receipt'}</button>
  </form>
}

function EntryForm({ statement, change, close, receiptUploads, receiptLimit }: {
  statement: Statement; change: Change; close: () => void; receiptUploads: boolean; receiptLimit: number
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  function dismiss() {
    dialog.current?.close()
    close()
  }

  const [items, setItems] = useState([blank()])
  const [eventId, setEventId] = useState('')
  const [category, setCategory] = useState('')
  const [kind, setKind] = useState<Kind>('Expense')
  const [status, setStatus] = useState<Status>('Paid')
  const [drafts, setDrafts] = useState<ReceiptDraft[]>([])
  const [preparingReceipt, setPreparingReceipt] = useState(false)
  const [account, setAccount] = useState<Account>('Cash')
  const [notesOpen, setNotesOpen] = useState(false)
  const [receiptsOpen, setReceiptsOpen] = useState(false)
  const [error, setError] = useState('')
  const splitAccounts = kind === 'Expense' && status === 'Paid'
  const event = statement.events.find((row) => row.id === eventId)
  const plans = kind === 'Expense' ? event?.plans.filter((plan) => !plan.cancelled) ?? [] : []
  const planCategory = (planId: string) => plans.find((plan) => plan.id === planId)?.category
  // A category with exactly one allotted item links new items to it by default.
  const defaultPlan = (name: string) => {
    const matches = plans.filter((plan) => plan.category === name)
    return matches.length === 1 ? matches[0].id : ''
  }
  function chooseCategory(name: string) {
    setCategory(name)
    setItems(items.map((item) => planCategory(item.planId) === name ? item : { ...item, planId: defaultPlan(name) }))
  }
  const total = items.reduce((sum, row) => {
    try { return sum + parseMoney(row.price) * (Number(row.quantity) || 0) } catch { return sum }
  }, 0)

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (preparingReceipt) return
    const data = new FormData(e.currentTarget)
    try {
      const entry: Entry = {
        id: crypto.randomUUID(), day: value(data, 'day'), eventId, category: event ? category : value(data, 'category'),
        items: items.map((row) => ({ name: row.name.trim(), quantity: Number(row.quantity), price: parseMoney(row.price),
          planId: (kind === 'Expense' && row.planId) || undefined, account: splitAccounts ? row.account || undefined : undefined })),
        kind, status, account: status === 'To Reimburse' ? 'Personal Funds' : account,
        person: value(data, 'person'), notes: value(data, 'notes'),
        receipts: drafts.length ? toReceipts(drafts, items.map(({ id }) => id)) : undefined,
      }
      if (kind === 'Reimbursement') throw new Error('Open an outstanding expense and use Record payment to link the reimbursement.')
      const next = postEntry(statement, entry)
      change(() => next)
      dismiss()
    } catch (failure) { setError((failure as Error).message) }
  }

  const lineTotal = (row: typeof items[number]) => {
    try { return parseMoney(row.price) * (Number(row.quantity) || 0) } catch { return 0 }
  }
  const otherKinds = kinds.filter((option) => !mainKinds.includes(option) && option !== 'Reimbursement')

  return <dialog ref={dialog} className="demo-entry-dialog demo-txn" aria-labelledby="demo-entry-title" onCancel={(event) => {
    event.preventDefault()
    dismiss()
  }}>
    <form className="demo-txn-form" onSubmit={submit}>
      <header className="demo-txn-head">
        <h2 id="demo-entry-title">Add transaction</h2>
        <button type="button" className="demo-icon" title="Close transaction form" aria-label="Close transaction form" onClick={dismiss}>×</button>
      </header>
      <div className="demo-txn-body">
        <div className="demo-txn-kind">
          <Choice label="Type" options={mainKinds} value={kind} onChange={(next) => { setKind(next); setStatus('Paid') }} />
          <label className="demo-txn-other">Other type<select value={mainKinds.includes(kind) ? '' : kind}
            onChange={(e) => { if (e.target.value) { setKind(e.target.value as Kind); setStatus('Paid') } }}>
            <option value="">Choose…</option>{otherKinds.map((option) => <option key={option}>{option}</option>)}
          </select></label>
        </div>

        <section className="demo-txn-group" aria-label="Date and payment">
          <label className="demo-txn-date">Date<input name="day" type="date" defaultValue={today()} required /></label>
          {kind === 'Expense' && <Choice label="Status" options={['Paid', 'To Pay', 'To Reimburse'] as const} value={status}
            labels={{ 'To Pay': 'To pay', 'To Reimburse': 'To reimburse' }} onChange={setStatus} />}
          {status === 'To Reimburse'
            ? <p className="demo-txn-hint">Paid with personal funds. It stays owed until you record the reimbursement.</p>
            : <Choice label={kind === 'Transfer' ? 'From' : status === 'To Pay' ? 'Will be paid from' : 'Paid from'}
              options={accounts} value={account} onChange={setAccount} />}
        </section>

        <section className="demo-txn-group" aria-label="Event">
          <label>Event<select value={eventId} onChange={(e) => {
            setEventId(e.target.value)
            setCategory('')
            setItems(items.map((item) => ({ ...item, planId: '' })))
          }}><option value="">No event</option>{statement.events.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          {event && <label>Category<select value={category} onChange={(e) => chooseCategory(e.target.value)} required>
            <option value="">Choose category</option>{event.categories.map((name) => <option key={name}>{name}</option>)}</select></label>}
        </section>

        <section className="demo-txn-section">
          <h3>Items</h3>
          <ol className="demo-txn-items">
            {items.map((item, index) => {
              const edit = (patch: Partial<typeof item>) => setItems(items.map((row) => row.id === item.id ? { ...row, ...patch } : row))
              return <li className="demo-txn-item" key={item.id}>
                <div className="demo-txn-line">
                  <label className="demo-txn-name"><span className="sr-only">Item {index + 1}</span><input value={item.name}
                    onChange={(e) => edit({ name: e.target.value })} required maxLength={150} placeholder={'Item ' + (index + 1) + ' name'} /></label>
                  <label className="demo-txn-qty">Qty<input value={item.quantity} onChange={(e) => edit({ quantity: e.target.value })} type="number" min="1" max="999" required /></label>
                  <label className="demo-txn-price">Price each<input value={item.price} onChange={(e) => edit({ price: e.target.value })} inputMode="decimal" placeholder="0.00" required /></label>
                  <output className="demo-txn-total" aria-label={'Item ' + (index + 1) + ' total'}>{money(lineTotal(item))}</output>
                  {items.length > 1 && <button type="button" className="demo-icon demo-txn-remove" aria-label={'Remove item ' + (index + 1)}
                    title="Remove item" onClick={() => setItems(items.filter((row) => row.id !== item.id))}>×</button>}
                </div>
                {plans.length > 0 && <label className="demo-txn-plan">Allotted item<select value={item.planId} onChange={(e) => {
                  const category = planCategory(e.target.value)
                  if (category) chooseCategory(category)
                  setItems((current) => current.map((row) => row.id === item.id ? { ...row, planId: e.target.value } : row))
                }}>
                  <option value="">Not from an allotted item</option>
                  {plans.map((plan) => <option value={plan.id} key={plan.id}>{plan.name} ({plan.category}, {money(plan.quantity * plan.price)})</option>)}
                </select></label>}
                {splitAccounts && items.length > 1 && <label className="demo-txn-plan">Paid from<select value={item.account} onChange={(e) => edit({ account: e.target.value as Account | '' })}>
                  <option value="">Same as above</option>{accounts.map((option) => <option key={option}>{option}</option>)}
                </select></label>}
              </li>
            })}
          </ol>
          {items.length < 25 && <button type="button" className="demo-txn-add" onClick={() => setItems([...items, { ...blank(), planId: defaultPlan(category) }])}>
            <span aria-hidden="true">+</span> Add another item</button>}
        </section>

        <label>Person in charge<input name="person" maxLength={120} required placeholder="Who bought or received it" /></label>

        {(notesOpen || receiptsOpen) && <section className="demo-txn-section">
          {notesOpen && <>
            {!event && <label>Category<input name="category" maxLength={500} placeholder="For example: Supplies" /></label>}
            <label>Notes<input name="notes" maxLength={500} /></label>
          </>}
          {receiptsOpen && receiptUploads && <ReceiptPicker items={items.map((item, index) => ({ key: item.id, label: item.name.trim() || 'Item ' + (index + 1) }))}
            drafts={drafts} setDrafts={setDrafts} room={maxReceipts} receiptLimit={receiptLimit} onError={setError} onBusy={setPreparingReceipt} />}
        </section>}
        {(!notesOpen || (receiptUploads && !receiptsOpen)) && <div className="demo-txn-more">
          {!notesOpen && <button type="button" onClick={() => setNotesOpen(true)}><span aria-hidden="true">+</span> Add {event ? 'notes' : 'category or notes'}</button>}
          {receiptUploads && !receiptsOpen && <button type="button" onClick={() => setReceiptsOpen(true)}><span aria-hidden="true">+</span> Attach receipts</button>}
        </div>}
      </div>
      <footer className="demo-txn-foot">
        {error && <p className="demo-error" role="alert">{error}</p>}
        <div className="demo-txn-sum"><span>Total</span><strong>{money(total)}</strong></div>
        <button type="button" onClick={dismiss}>Cancel</button>
        <button className="demo-primary" disabled={preparingReceipt}>{preparingReceipt ? 'Preparing photo…' : 'Save'}</button>
      </footer>
    </form>
  </dialog>
}

const mainKinds: Kind[] = ['Expense', 'Income', 'Transfer']

// A row of tap buttons for a short list of choices (native radio buttons underneath).
function Choice<T extends string>({ label, options, value, onChange, labels = {} }: {
  label: string; options: readonly T[]; value: T; onChange: (value: T) => void; labels?: Partial<Record<T, string>>
}) {
  const name = useId()
  return <fieldset className="demo-choice">
    <legend>{label}</legend>
    <div>{options.map((option) => <label key={option}>
      <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} />
      <span>{labels[option] ?? option}</span>
    </label>)}</div>
  </fieldset>
}

export default function StatementLedger({ statement, change, edit, user, receiptUploads, receiptLimit, saving, initial, eventFilter = '', startAdding = false }: {
  statement: Statement; change: Change; edit: boolean; user: User; receiptUploads: boolean; receiptLimit: number
  saving: boolean; initial?: string; eventFilter?: string; startAdding?: boolean
}) {
  const [search, setSearch] = useState('')
  const [searchResponse, setSearchResponse] = useState<{ query: string; statement: Statement; ids?: Set<string> }>()
  const [type, setType] = useState('')
  const [eventId, setEventId] = useState(eventFilter)
  const [accountFilter, setAccountFilter] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [statusFilter, setStatusFilter] = useState('')
  const [newest, setNewest] = useState(true)
  const [full, setFull] = useState(false)
  const [adding, setAdding] = useState(startAdding && edit)
  const [selected, setSelected] = useState(initial ?? '')
  const [error, setError] = useState('')
  const totals = finance(statement)
  const query = search.trim().toLowerCase()
  const result = !saving && searchResponse?.query === query && searchResponse.statement === statement ? searchResponse : undefined

  useEffect(() => {
    if (!query || saving) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const { ids } = await api<{ ids: string[] }>('statements/' + statement.id + '/search?q=' + encodeURIComponent(query), undefined, controller.signal)
        if (!controller.signal.aborted) setSearchResponse({ query, statement, ids: new Set(ids) })
      } catch {
        if (!controller.signal.aborted) setSearchResponse({ query, statement })
      }
    }, 300)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, statement, saving])
  const activeFilters = [type, eventId, accountFilter, statusFilter, !newest].filter(Boolean).length
  const auditor = edit && user.role === 'auditor'
  const details = statement.entries.find((entry) => entry.id === selected)
  const reversed = new Set(statement.entries.flatMap((row) => row.reverses ? [row.reverses] : []))
  const settled = new Set(statement.entries.flatMap((row) => row.settles && !reversed.has(row.id) ? [row.settles] : []))
  const canSettle = details && details.status !== 'Paid' && !settled.has(details.id) && !reversed.has(details.id)
  const displayStatus = (entry: Entry) => reversed.has(entry.id) ? 'Reversed' : settled.has(entry.id) ? 'Settled' : entry.status
  const paymentAccounts = (entry: Entry) => {
    if (entry.status !== 'Paid') return [entry.account]
    const delta = movements(entry)
    return accounts.filter((account) => delta[account] !== 0)
  }
  const visible = ledger(statement).filter(({ entry }) => {
    const event = statement.events.find((row) => row.id === entry.eventId)?.name
    return (!type || entry.kind === type) && (!eventId || entry.eventId === eventId) &&
      (!accountFilter || paymentAccounts(entry).some((account) => account === accountFilter)) &&
      (!statusFilter || displayStatus(entry) === statusFilter) &&
      (!query || (result?.ids ? result.ids.has(entry.id) : matchesLedgerEntry(entry, event, query)))
  })
  if (newest) visible.reverse()

  const eventName = (entry: Entry) => statement.events.find(({ id }) => id === entry.eventId)?.name
  const entryType = (entry: Entry) => entry.reverses ? 'Reversal' : entry.kind

  function exportLedger() {
    const filename = statement.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    downloadCsv((filename || 'statement') + '-ledger.csv', [
      [...columns, 'Running Cash (PHP)', 'Running GCash (PHP)'],
      ...visible.map(({ entry, balances }) => [
        entry.day, entry.id, eventName(entry) ?? '', entry.items.map(({ name }) => name).join(' / '), entry.category,
        entry.items.length === 1 ? entry.items[0].quantity : entry.items.map(({ quantity }) => quantity).join(' / '),
        entry.items.length === 1 ? entry.items[0].price / 100 : entry.items.map(({ price }) => (price / 100).toFixed(2)).join(' / '),
        amount(entry) / 100, entryType(entry), paymentAccounts(entry).join(' / '), displayStatus(entry), entry.person,
        receiptNames(entry), entry.notes, balances.Cash / 100, balances.GCash / 100,
      ]),
    ])
  }

  useEffect(() => {
    if (!full || adding || details) return
    const exit = (event: KeyboardEvent) => { if (event.key === 'Escape') setFull(false) }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [full, adding, details])

  function settle(e: FormEvent<HTMLFormElement>, original: Entry) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    try {
      const entry: Entry = {
        ...original, id: crypto.randomUUID(), day: value(form, 'day'), status: 'Paid',
        kind: original.status === 'To Reimburse' ? 'Reimbursement' : 'Payment',
        account: value(form, 'account') as Account, receipts: undefined, settles: original.id, review: undefined, history: undefined,
      }
      if (entry.day < original.day) throw new Error('Payment date must be on or after the expense date.')
      change(() => postEntry(statement, entry))
      setError('')
    } catch (failure) { setError((failure as Error).message) }
  }

  return <div className={full ? 'demo-fullscreen grid content-start gap-4' : 'grid gap-4'}>
    <dl className="demo-panel demo-ledger-summary">
      <div><dt>Cash</dt><dd>{money(totals.balances.Cash)}</dd></div>
      <div><dt>GCash</dt><dd>{money(totals.balances.GCash)}</dd></div>
      <div><dt>Received</dt><dd>{money(totals.received)}</dd></div>
      <div><dt>Paid expenses</dt><dd>{money(totals.spent)}</dd></div>
    </dl>
    <div className="demo-panel demo-ledger-controls">
      {adding && <EntryForm statement={statement} change={change} receiptUploads={receiptUploads} receiptLimit={receiptLimit} close={() => setAdding(false)} />}
      <div className="demo-ledger-filters" role="group" aria-label="Ledger filters">
        <input type="search" aria-label="Search ledger" placeholder="Search ledger" maxLength={120} value={search} onChange={(e) => setSearch(e.target.value)} />
        <button type="button" className="demo-mobile-filter-toggle" aria-expanded={filtersOpen} aria-controls="ledger-filter-options"
          onClick={() => setFiltersOpen(!filtersOpen)}>
          Filters{activeFilters > 0 && ' (' + activeFilters + ')'}
        </button>
        <div id="ledger-filter-options" className={'demo-ledger-filter-options' + (filtersOpen ? ' is-open' : '')}>
        <label className="demo-ledger-select"><select aria-label="Transaction type" value={type} onChange={(e) => setType(e.target.value)}><option value="">Type</option>
          {[...kinds, 'Payment'].map((kind) => <option key={kind}>{kind}</option>)}</select></label>
        <label className="demo-ledger-select"><select aria-label="Events" value={eventId} onChange={(e) => setEventId(e.target.value)}><option value="">Events</option>
          {statement.events.map((event) => <option value={event.id} key={event.id}>{event.name}</option>)}</select></label>
        <label className="demo-ledger-select"><select aria-label="Account" value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}><option value="">Account</option>
          {[...accounts, 'Personal Funds'].map((account) => <option key={account}>{account}</option>)}</select></label>
        <label className="demo-ledger-select"><select aria-label="Payment status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="">Status</option>
          {['Paid', 'To Pay', 'To Reimburse', 'Settled', 'Reversed'].map((status) => <option key={status}>{status}</option>)}</select></label>
        <label className="demo-ledger-select"><select aria-label="Sort by date" value={newest ? 'newest' : 'oldest'} onChange={(e) => setNewest(e.target.value === 'newest')}>
          <option value="oldest">Date ↑</option><option value="newest">Date ↓</option>
        </select></label>
        </div>
      </div>
      <div className="demo-actions demo-ledger-tools" role="group" aria-label="Ledger actions">
        <button type="button" className="demo-csv-button" title="Download filtered Ledger as CSV" aria-label="Download Ledger CSV" onClick={exportLedger}>
          <span className="demo-download-icon" aria-hidden="true">↓</span> CSV
        </button>
        {edit && <button type="button" className="demo-primary demo-icon demo-phone-hide" title="Add transaction" aria-label="Add transaction" aria-expanded={adding}
          aria-haspopup="dialog" onClick={() => { setAdding(true); setSelected('') }}><span aria-hidden="true">+</span></button>}
        <button type="button" className="demo-icon" title={full ? 'Exit fullscreen' : 'Fullscreen spreadsheet'}
          aria-label={full ? 'Exit fullscreen' : 'Fullscreen spreadsheet'} onClick={() => setFull(!full)}>
          <span aria-hidden="true">{full ? '×' : '⛶'}</span>
        </button>
      </div>
    </div>
    {query && result && !result.ids && <p role="status" className="demo-notice">Showing matches from the records already loaded.</p>}
    {!full && <ul className="demo-mobile-ledger" aria-label="Ledger transactions">
      {visible.map(({ entry }) => (
        <li key={entry.id}>
          <button type="button" className="demo-mobile-transaction" aria-haspopup="dialog"
            onClick={() => { setSelected(entry.id); setAdding(false); setError('') }}>
            <span className="demo-mobile-transaction-main">
              <strong>{entry.items.map(({ name }) => name).join(' / ')}</strong>
              <span>{shortDate(entry.day)}</span>
              <span>{entryType(entry)}{eventName(entry) && ', ' + eventName(entry)}</span>
            </span>
            <span className="demo-mobile-transaction-amount">
              <strong className="demo-amount" data-tone={flow(entry).tone}>{flow(entry).sign}{money(amount(entry))}</strong>
              <span className="demo-status" data-tone={statusTone(displayStatus(entry))}>{displayStatus(entry)}</span>
            </span>
          </button>
        </li>
      ))}
      {!visible.length && <li className="demo-panel">No matching transactions.</li>}
    </ul>}
    <div className={full ? 'min-w-0' : 'demo-ledger-spreadsheet min-w-0'}>
    <Sheet title="General ledger" columns={['Date', 'What', 'Event', 'Type', 'Account', 'Amount', 'Status', 'Receipts', 'Balance after']}
      numeric={['Amount', 'Balance after']}
      rows={visible.map(({ entry, balances }) => {
        const open = () => { setSelected(entry.id); setAdding(false); setError('') }
        const { tone, sign } = flow(entry)
        return { id: entry.id, open, cells: [
          shortDate(entry.day),
          <div key="what" className="demo-cell">
            <button type="button" className="demo-cell-main" aria-haspopup="dialog" onClick={open}>{entry.items.map((item) => item.name).join(' / ')}</button>
            <span>{entry.person}</span>
          </div>,
          <div key="event" className="demo-cell"><span>{eventName(entry) ?? '—'}</span>{entry.category && <span>{entry.category}</span>}</div>,
          entryType(entry), paymentAccounts(entry).join(' / '),
          <span key="amount" className="demo-amount" data-tone={tone}>{sign}{money(amount(entry))}</span>,
          <span key="status" className="demo-status" data-tone={statusTone(displayStatus(entry))}>{displayStatus(entry)}</span>,
          entry.receipts?.length ? '🧾 ' + entry.receipts.length : '—',
          <div key="balance" className="demo-cell"><span>Cash {money(balances.Cash)}</span><span>GCash {money(balances.GCash)}</span></div>,
        ] }
      })} />
    </div>
    {details && <StatementDialog title="Transaction details" key={details.id} close={() => setSelected('')}>{() =>
      <div className="grid gap-4">
      <p className="demo-actions">{shortDate(details.day)}
        <span className="demo-status" data-tone={details.review === 'Verified' ? 'in' : details.review === 'Flagged' ? 'out' : 'neutral'}>
          {details.review ?? 'Pending review'}</span></p>
      <ul>{details.items.map((item, index) => <li key={index}>{item.name} · {item.quantity} × {money(item.price)} = {money(item.quantity * item.price)}
        {details.kind === 'Expense' && details.status === 'Paid' && <> · {item.account ?? details.account}</>}</li>)}</ul>
      {Boolean(details.receipts?.length) && <div><h3 className="font-semibold">Receipts</h3>
        <ul className="grid gap-1">{details.receipts?.map((receipt, index) => <li key={receipt.id}>
          <ReceiptButton file={receipt.file} label={receiptLabel(receipt, index)} /> covers {receiptItems(details, receipt).map(({ name }) => name).join(', ')}
        </li>)}</ul>
      </div>}
      {receiptUploads && edit && (details.receipts?.length ?? 0) < maxReceipts &&
        <AttachReceipts key={details.receipts?.length ?? 0} entry={details} change={change} receiptLimit={receiptLimit} />}
      {edit && <AllottedItems entry={details} statement={statement} change={change} actor={user.display_name} />}
      {Boolean(details.history?.length) && <div><h3>Activity history</h3><ul>{details.history?.map((event) =>
        <li key={event.id}>{new Date(event.at).toLocaleString()} · {event.detail}</li>)}</ul></div>}
      {edit && <form className="demo-form" onSubmit={(e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const person = value(form, 'person')
        if (!person) { setError('Enter the person in charge.'); return }
        const notes = value(form, 'notes')
        const audit = { id: crypto.randomUUID(), at: new Date().toISOString(), detail: user.display_name + ' updated transaction details.' }
        change((current) => ({ ...current, entries: current.entries.map((row) => row.id === details.id
          ? { ...row, person, notes, history: [...(row.history ?? []), audit] } : row) }))
        setError('')
      }}>
        <label>Person in charge<input name="person" defaultValue={details.person} required maxLength={120} /></label>
        <label>Notes<input name="notes" defaultValue={details.notes} maxLength={500} /></label>
        <button>Save details</button>
      </form>}
      {edit && canSettle && <form className="demo-form" onSubmit={(e) => settle(e, details)}>
        <label>Payment date<input name="day" type="date" defaultValue={today()} required /></label>
        <label>Pay from<select name="account">{accounts.map((account) => <option key={account}>{account}</option>)}</select></label>
        <button>Record payment of {money(amount(details))}</button>
      </form>}
      {edit && details.status === 'Paid' && !details.reverses && !reversed.has(details.id) && <form className="demo-form" onSubmit={(e) => {
        e.preventDefault()
        const reason = value(new FormData(e.currentTarget), 'reason')
        if (!reason) return
        const reversal: Entry = { ...details, id: crypto.randomUUID(), day: [today(), details.day].sort()[1],
          reverses: details.id, settles: undefined, notes: reason, receipts: undefined, review: undefined, history: undefined }
        change((current) => ({ ...current, entries: [...current.entries, reversal] }))
      }}><label>Reversal reason<input name="reason" required maxLength={500} /></label><button>Reverse transaction</button></form>}
      {auditor && details.createdBy === user.id && <p className="demo-notice">You recorded this transaction, so another reviewer must verify it.</p>}
      {auditor && details.createdBy !== user.id && <div className="demo-actions">{(['Verified', 'Flagged'] as const).map((review) =>
        <button key={review} onClick={() => {
          const audit = { id: crypto.randomUUID(), at: new Date().toISOString(), detail: user.display_name + ' (Auditor): ' + review }
          change((current) => ({ ...current, entries: current.entries.map((row) =>
            row.id === details.id ? { ...row, review, history: [...(row.history ?? []), audit] } : row) }))
        }}>{review === 'Verified' ? 'Verify' : 'Flag'}</button>)}</div>}
      {error && <p className="demo-error" role="alert">{error}</p>}
      </div>
    }</StatementDialog>}
  </div>
}

function AllottedItems({ entry, statement, change, actor }: { entry: Entry; statement: Statement; change: Change; actor: string }) {
  const event = statement.events.find(({ id }) => id === entry.eventId)
  if (entry.kind !== 'Expense' || entry.reverses || !event) return null
  const options = event.plans.filter((plan) => plan.category === entry.category)
  if (!options.length) return <p className="text-sm">No allotted items in the {entry.category} category of {event.name}.</p>
  return <form className="demo-form" onSubmit={(e) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const planIds = entry.items.map((_, index) => value(form, 'plan' + index) || undefined)
    if (planIds.every((planId, index) => planId === entry.items[index].planId)) return
    const audit = { id: crypto.randomUUID(), at: new Date().toISOString(), detail: actor + ' changed the allotted items.' }
    change((current) => ({ ...current, entries: current.entries.map((row) => row.id === entry.id ? {
      ...row, items: row.items.map((item, index) => ({ ...item, planId: planIds[index] })), history: [...(row.history ?? []), audit],
    } : row) }))
  }}>
    <h3 className="demo-span font-semibold">Allotted items</h3>
    {entry.items.map((item, index) => <label key={index}>{item.name}
      <select name={'plan' + index} defaultValue={item.planId ?? ''}>
        <option value="">Not from an allotted item</option>
        {options.filter((plan) => !plan.cancelled || plan.id === item.planId).map((plan) =>
          <option key={plan.id} value={plan.id}>{plan.name}{plan.cancelled ? ' (cancelled)' : ''}</option>)}
      </select>
    </label>)}
    <button>Save allotted items</button>
  </form>
}
