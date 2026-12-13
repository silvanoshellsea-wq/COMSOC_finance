import { Dialog } from '../components/Dialog'
import { Sheet } from '../components/Sheet'
import { money, today, value } from '../lib/format'
import { accounts, finance, ledger, movements, parseMoney, postEntry } from '../lib/statementModel'
import type { Account, Change, Statement } from '../lib/statementModel'
import { useState } from 'react'
import type { FormEvent } from 'react'

export function Cash({ statement, change, edit, recordedBy, openEntry, startAdding = false }: {
  statement: Statement; change: Change; edit: boolean; recordedBy: string; openEntry: (id: string) => void; startAdding?: boolean
}) {
  const [accountFilter, setAccountFilter] = useState<Account | ''>('')
  const [adding, setAdding] = useState(startAdding && edit)
  const totals = finance(statement)
  const history = ledger(statement).reverse().flatMap(({ entry, balances }) => {
    const delta = movements(entry)
    return accounts.filter((account) => delta[account] !== 0 && (!accountFilter || accountFilter === account)).map((account) => ({
      id: entry.id + '-' + account,
      entry, account, movement: delta[account], balance: balances[account], open: () => openEntry(entry.id),
      cells: [
        entry.day,
        <button key="entry" className="demo-link" onClick={() => openEntry(entry.id)}>{entry.items.map(({ name }) => name).join(' / ')}</button>,
        entry.reverses ? 'Reversal' : entry.kind,
        account,
        delta[account] > 0 ? money(delta[account]) : '—',
        delta[account] < 0 ? money(-delta[account]) : '—',
        money(balances[account]),
      ],
    }))
  })
  return <div className="grid gap-4">
    {edit && <div className="demo-actions demo-phone-hide">
      <button type="button" className="demo-primary demo-icon" aria-haspopup="dialog" aria-label="Add funds or adjust balance"
        title="Add funds or adjust balance" onClick={() => setAdding(true)}><span aria-hidden="true">+</span></button>
    </div>}
    {edit && adding && <CashEntry statement={statement} change={change} recordedBy={recordedBy} close={() => setAdding(false)} />}
    <dl className="demo-cash-mobile">
      {accounts.map((account) => <div className="demo-panel" key={account}>
        <dt>{account}</dt><dd>{money(totals.balances[account])}</dd>
      </div>)}
    </dl>
    <div className="demo-cash-desktop">
    <Sheet title="Account balances" columns={['Account', 'Opening', 'Received', 'Paid', 'Net Transfers', 'Recorded Balance']}
    rows={accounts.map((account) => {
      let received = 0, paid = 0, transfers = 0
      for (const entry of statement.entries) {
        const delta = movements(entry)[account]
        if (entry.kind === 'Transfer') transfers += delta
        else if (delta >= 0) received += delta
        else paid -= delta
      }
      return { id: account, cells: [account, ...[statement.opening[account], received, paid, transfers, totals.balances[account]].map(money)] }
    })} />
    </div>
    <section className="demo-panel grid gap-3">
      <div className="demo-actions justify-between">
        <h2>Account movement history</h2>
        <label>Account<select value={accountFilter} onChange={(event) => setAccountFilter(event.target.value as Account | '')}>
          <option value="">All accounts</option>
          {accounts.map((account) => <option key={account}>{account}</option>)}
        </select></label>
      </div>
      <div className="demo-cash-desktop"><Sheet title="Account movement history" columns={['Date', 'Ledger Transaction', 'Type', 'Account', 'Money In', 'Money Out', 'Balance After']}
        rows={history} /></div>
      <ul className="demo-cash-mobile demo-cash-history" aria-label="Account movements">
        {history.map(({ id, entry, account, movement, balance }) => <li key={id}>
          <button className="demo-mobile-transaction" onClick={() => openEntry(entry.id)} aria-haspopup="dialog">
            <span className="demo-mobile-transaction-main"><strong>{entry.items.map(({ name }) => name).join(' / ')}</strong>
              <span>{entry.day} · {account}</span></span>
            <span className="demo-mobile-transaction-amount"><strong>{movement > 0 ? '+' : '−'}{money(Math.abs(movement))}</strong>
              <span>{money(balance)} after</span></span>
          </button>
        </li>)}
        {!history.length && <li>No cash movements recorded yet.</li>}
      </ul>
    </section>
  </div>
}

export function CashEntry({ statement, change, recordedBy, close }: {
  statement: Statement; change: Change; recordedBy: string; close: () => void
}) {
  const [kind, setKind] = useState<'Income' | 'Adjustment in' | 'Adjustment out'>('Income')
  const [error, setError] = useState('')

  function save(event: FormEvent<HTMLFormElement>, dismiss: () => void) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    try {
      const account = accounts.find((option) => option === value(form, 'account'))
      const notes = value(form, 'notes')
      const price = parseMoney(value(form, 'amount'))
      if (!account || !notes || price <= 0) throw new Error('Choose an account and enter a positive amount and description.')
      const next = postEntry(statement, {
        id: crypto.randomUUID(), day: value(form, 'day'), eventId: '', category: '',
        items: [{ name: notes.slice(0, 150), quantity: 1, price }],
        kind, account, status: 'Paid', person: recordedBy, notes,
      })
      change(() => next)
      dismiss()
    } catch (failure) { setError((failure as Error).message) }
  }

  return <Dialog title="Add funds or adjust balance" close={close}>{(dismiss) =>
    <form className="demo-form" onSubmit={(event) => save(event, dismiss)}>
      <label>Action<select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
        <option value="Income">Record funds received</option>
        <option value="Adjustment in">Correct balance · increase</option>
        <option value="Adjustment out">Correct balance · decrease</option>
      </select></label>
      <label>Account<select name="account">{accounts.map((account) => <option key={account}>{account}</option>)}</select></label>
      <label>Date<input name="day" type="date" defaultValue={today()} required /></label>
      <label>Amount (PHP)<input name="amount" inputMode="decimal" required /></label>
      <label className="demo-span">{kind === 'Income' ? 'Source or description' : 'Reason for correction'}
        <input name="notes" maxLength={500} required /></label>
      <p className="demo-span text-sm">{kind === 'Income'
        ? 'This adds to funds received and increases the selected account balance.'
        : 'This changes the recorded account balance. The original opening balance stays in the statement history.'}</p>
      {error && <p className="demo-error demo-span" role="alert">{error}</p>}
      <div className="demo-span demo-actions">
        <button className="demo-primary">{kind === 'Income' ? 'Record funds' : 'Save correction'}</button>
        <button type="button" onClick={dismiss}>Cancel</button>
      </div>
    </form>
  }</Dialog>
}
