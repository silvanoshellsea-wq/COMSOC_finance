import { Sheet } from '../components/Sheet'
import { money, today, value } from '../lib/format'
import { accounts, ledger, parseMoney } from '../lib/statementModel'
import type { Account, Change, Statement } from '../lib/statementModel'
import { useState } from 'react'

export function Reconciliation({ statement, change, edit }: { statement: Statement; change: Change; edit: boolean }) {
  const [error, setError] = useState('')
  return <div className="grid gap-4">
    <Sheet title="Reconciliation history" columns={['Date', 'Account', 'Recorded', 'Counted', 'Difference', 'Notes']}
      rows={(statement.counts ?? []).map((row) => ({ id: row.id, cells: [row.day, row.account, money(row.expected),
        money(row.actual), money(row.actual - row.expected), row.notes] }))} />
    {edit && <form className="demo-panel demo-form" onSubmit={(e) => {
      e.preventDefault()
      const form = e.currentTarget
      const data = new FormData(form)
      try {
        const account = value(data, 'account') as Account
        const day = value(data, 'day')
        const expected = ledger(statement).filter(({ entry }) => entry.day <= day).at(-1)?.balances[account] ?? statement.opening[account]
        const row = { id: crypto.randomUUID(), account, day, expected, actual: parseMoney(value(data, 'actual')), notes: value(data, 'notes') }
        change((current) => ({ ...current, counts: [...(current.counts ?? []), row] }))
        setError('')
        form.reset()
      } catch (failure) { setError((failure as Error).message) }
    }}>
      <h2 className="demo-span">Record account count</h2>
      <label>Account<select name="account">{accounts.map((account) => <option key={account}>{account}</option>)}</select></label>
      <label>Count date<input name="day" type="date" defaultValue={today()} required /></label>
      <label>Counted amount (PHP)<input name="actual" inputMode="decimal" required /></label>
      <label>Notes<input name="notes" maxLength={500} /></label>
      <button className="demo-primary">Record count</button>
    </form>}
    {error && <p className="demo-error" role="alert">{error}</p>}
  </div>
}
