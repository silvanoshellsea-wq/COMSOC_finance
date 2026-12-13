import { Choice } from '../components/Choice'
import { Dialog } from '../components/Dialog'
import { AttachReceipts, ReceiptButton, ReceiptPicker, receiptLabel, receiptNames, toReceipts } from '../components/Receipts'
import type { ReceiptDraft } from '../components/Receipts'
import { Sheet } from '../components/Sheet'
import { api } from '../lib/api'
import type { User } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { flow, money, shortDate, statusTone, today, value } from '../lib/format'
import { matchesLedgerEntry } from '../lib/ledgerSearch'
import { accounts, amount, finance, itemCategory, itemEvent, kinds, ledger, maxReceipts, movements, parseMoney, postEntry, receiptItems } from '../lib/statementModel'
import type { Account, Change, Entry, Kind, Statement, Status } from '../lib/statementModel'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'

const blank = () => ({ id: crypto.randomUUID(), name: '', quantity: '1', price: '', eventId: '', category: '', planId: '', account: '' as Account | '' })

type Charge = { eventId: string; category: string; planId: string }

// Stores an item's event and category only when they differ from its transaction's.
const charged = (eventId: string, category: string, charge: Charge) => ({
  eventId: charge.eventId !== eventId ? charge.eventId : undefined,
  category: charge.eventId !== eventId || charge.category !== category ? charge.category : undefined,
  planId: charge.planId || undefined,
})

// Every event, category and allotted item an item can be charged to.
function ChargeSelect({ statement, value, onChange, label = 'Charge to', plans = true }: {
  statement: Statement; value: Charge; onChange: (charge: Charge) => void; label?: string; plans?: boolean
}) {
  const key = (charge: Charge) => JSON.stringify([charge.eventId, charge.category, charge.planId])
  return <label className="demo-txn-plan">{label}<select value={value.eventId && value.category ? key(value) : ''} onChange={(e) => {
    const [eventId, category, planId] = e.target.value ? JSON.parse(e.target.value) as string[] : ['', '', '']
    onChange({ eventId, category, planId })
  }}>
    <option value="">No event</option>
    {statement.events.map((event) => <optgroup key={event.id} label={event.name}>
      {event.categories.flatMap((category) => [
        <option key={category} value={key({ eventId: event.id, category, planId: '' })}>{event.name}: {category}</option>,
        ...event.plans.filter((plan) => plans && plan.category === category && (!plan.cancelled || plan.id === value.planId)).map((plan) =>
          <option key={plan.id} value={key({ eventId: event.id, category, planId: plan.id })}>
            {event.name}: {category}, {plan.name} ({money(plan.quantity * plan.price)})</option>),
      ])}
    </optgroup>)}
  </select></label>
}

const columns = ['Transaction Date', 'Transaction ID', 'Event Name', 'Item / Material Name', 'Expense Category',
  'Quantity', 'Unit Price (PHP)', 'Total Amount (PHP)', 'Transaction Type', 'Payment Account', 'Payment Status', 'Person in Charge', 'Receipt', 'Notes']

export function EntryForm({ statement, change, close, receiptUploads, receiptLimit }: {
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
  const [kind, setKind] = useState<Kind>('Expense')
  const [status, setStatus] = useState<Status>('Paid')
  const [drafts, setDrafts] = useState<ReceiptDraft[]>([])
  const [preparingReceipt, setPreparingReceipt] = useState(false)
  const [account, setAccount] = useState<Account>('Cash')
  const [notesOpen, setNotesOpen] = useState(false)
  const [receiptsOpen, setReceiptsOpen] = useState(false)
  const [error, setError] = useState('')
  const splitAccounts = kind === 'Expense' && status === 'Paid'
  // Each item picks its own event; the first item's is stored as the transaction's.
  const { eventId, category } = items[0]
  const event = statement.events.find((row) => row.id === eventId)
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
          ...charged(eventId, category, kind === 'Expense' ? row : { ...row, planId: '' }), account: splitAccounts ? row.account || undefined : undefined })),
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
                {statement.events.length > 0 && <ChargeSelect statement={statement} value={item} onChange={edit} plans={kind === 'Expense'} />}
                {splitAccounts && items.length > 1 && <label className="demo-txn-plan">Paid from<select value={item.account} onChange={(e) => edit({ account: e.target.value as Account | '' })}>
                  <option value="">Same as above</option>{accounts.map((option) => <option key={option}>{option}</option>)}
                </select></label>}
              </li>
            })}
          </ol>
          {items.length < 25 && <button type="button" className="demo-txn-add" onClick={() => setItems([...items, { ...blank(), eventId: items.at(-1)!.eventId, category: items.at(-1)!.category }])}>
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

export function Ledger({ statement, change, edit, user, receiptUploads, receiptLimit, saving, initial, eventFilter = '', startAdding = false }: {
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
  // Items can be charged to different events, so one transaction may list several.
  const eventIds = (entry: Entry) => [...new Set(entry.items.map((item) => itemEvent(entry, item)))].filter(Boolean)
  const eventName = (entry: Entry) => eventIds(entry).map((id) => statement.events.find((row) => row.id === id)?.name).join(' / ') || undefined
  const categories = (entry: Entry) => [...new Set(entry.items.map((item) => itemCategory(entry, item)))].filter(Boolean).join(' / ')
  const visible = ledger(statement).filter(({ entry }) => {
    const event = eventName(entry)
    return (!type || entry.kind === type) && (!eventId || eventIds(entry).includes(eventId)) &&
      (!accountFilter || paymentAccounts(entry).some((account) => account === accountFilter)) &&
      (!statusFilter || displayStatus(entry) === statusFilter) &&
      (!query || (result?.ids ? result.ids.has(entry.id) : matchesLedgerEntry(entry, event, query)))
  })
  if (newest) visible.reverse()

  const entryType = (entry: Entry) => entry.reverses ? 'Reversal' : entry.kind

  function exportLedger() {
    const filename = statement.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    downloadCsv((filename || 'statement') + '-ledger.csv', [
      [...columns, 'Running Cash (PHP)', 'Running GCash (PHP)'],
      ...visible.map(({ entry, balances }) => [
        entry.day, entry.id, eventName(entry) ?? '', entry.items.map(({ name }) => name).join(' / '), categories(entry),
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
          <div key="event" className="demo-cell"><span>{eventName(entry) ?? '—'}</span>{categories(entry) && <span>{categories(entry)}</span>}</div>,
          entryType(entry), paymentAccounts(entry).join(' / '),
          <span key="amount" className="demo-amount" data-tone={tone}>{sign}{money(amount(entry))}</span>,
          <span key="status" className="demo-status" data-tone={statusTone(displayStatus(entry))}>{displayStatus(entry)}</span>,
          entry.receipts?.length ? '🧾 ' + entry.receipts.length : '—',
          <div key="balance" className="demo-cell"><span>Cash {money(balances.Cash)}</span><span>GCash {money(balances.GCash)}</span></div>,
        ] }
      })} />
    </div>
    {details && <Dialog title="Transaction details" key={details.id} close={() => setSelected('')}>{() =>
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
      <dl className="demo-ledger-summary">
        <div><dt>Total</dt><dd>{money(amount(details))}</dd></div>
        <div><dt>Type</dt><dd>{entryType(details)}</dd></div>
        {eventName(details) && <div><dt>Event</dt><dd>{eventName(details)}{categories(details) && ', ' + categories(details)}</dd></div>}
        <div><dt>Person in charge</dt><dd>{details.person}</dd></div>
        {details.notes && <div><dt>Notes</dt><dd>{details.notes}</dd></div>}
      </dl>
      {Boolean(details.history?.length) && <details><summary>Activity history</summary><ul>{details.history?.map((event) =>
        <li key={event.id}>{new Date(event.at).toLocaleString()} · {event.detail}</li>)}</ul></details>}
      {edit && <details><summary className="demo-link">Edit transaction</summary><div className="grid gap-4 pt-3">
      {receiptUploads && (details.receipts?.length ?? 0) < maxReceipts &&
        <AttachReceipts key={details.receipts?.length ?? 0} entry={details} change={change} receiptLimit={receiptLimit} />}
      <AllottedItems entry={details} statement={statement} change={change} actor={user.display_name} />
      <form className="demo-form" onSubmit={(e) => {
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
      </form>
      {details.status === 'Paid' && !details.reverses && !reversed.has(details.id) && <form className="demo-form" onSubmit={(e) => {
        e.preventDefault()
        const reason = value(new FormData(e.currentTarget), 'reason')
        if (!reason) return
        const reversal: Entry = { ...details, id: crypto.randomUUID(), day: [today(), details.day].sort()[1],
          reverses: details.id, settles: undefined, notes: reason, receipts: undefined, review: undefined, history: undefined }
        change((current) => ({ ...current, entries: [...current.entries, reversal] }))
      }}><label>Reversal reason<input name="reason" required maxLength={500} /></label><button>Reverse transaction</button></form>}
      </div></details>}
      {edit && canSettle && <form className="demo-form" onSubmit={(e) => settle(e, details)}>
        <label>Payment date<input name="day" type="date" defaultValue={today()} required /></label>
        <label>Pay from<select name="account">{accounts.map((account) => <option key={account}>{account}</option>)}</select></label>
        <button>Record payment of {money(amount(details))}</button>
      </form>}
      {auditor && details.createdBy === user.id && <p className="demo-notice">You recorded this transaction, so another reviewer must verify it.</p>}
      {auditor && details.createdBy !== user.id && <div className="demo-actions">{(['Verified', 'Flagged'] as const).map((review) =>
        <button key={review} onClick={() => {
          const audit = { id: crypto.randomUUID(), at: new Date().toISOString(), detail: user.display_name + ' (Auditor): ' + review }
          change((current) => ({ ...current, entries: current.entries.map((row) =>
            row.id === details.id ? { ...row, review, history: [...(row.history ?? []), audit] } : row) }))
        }}>{review === 'Verified' ? 'Verify' : 'Flag'}</button>)}</div>}
      {error && <p className="demo-error" role="alert">{error}</p>}
      </div>
    }</Dialog>}
  </div>
}

export function AllottedItems({ entry, statement, change, actor }: { entry: Entry; statement: Statement; change: Change; actor: string }) {
  const [charges, setCharges] = useState<Charge[]>(() => entry.items.map((item) =>
    ({ eventId: itemEvent(entry, item), category: itemCategory(entry, item), planId: item.planId ?? '' })))
  if (entry.kind !== 'Expense' || entry.reverses || !statement.events.length) return null
  return <form className="demo-form" onSubmit={(e) => {
    e.preventDefault()
    const items = entry.items.map((item, index) => ({ ...item, ...charged(entry.eventId, entry.category, charges[index]) }))
    if (JSON.stringify(items) === JSON.stringify(entry.items)) return
    const audit = { id: crypto.randomUUID(), at: new Date().toISOString(), detail: actor + ' changed where items are charged.' }
    change((current) => ({ ...current, entries: current.entries.map((row) => row.id === entry.id
      ? { ...row, items, history: [...(row.history ?? []), audit] } : row) }))
  }}>
    <h3 className="demo-span font-semibold">Charged to</h3>
    {entry.items.map((item, index) => <ChargeSelect key={index} label={item.name} statement={statement} value={charges[index]}
      onChange={(charge) => setCharges(charges.map((row, i) => i === index ? charge : row))} />)}
    <button>Save</button>
  </form>
}
