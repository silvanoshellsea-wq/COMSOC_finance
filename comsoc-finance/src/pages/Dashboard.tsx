import { money } from '../lib/format'
import { amount, finance, ledger } from '../lib/statementModel'
import type { Statement } from '../lib/statementModel'
import { useState } from 'react'

export function Dashboard({ statement, openLedger, openAllocation }: {
  statement: Statement; openLedger: () => void; openAllocation: () => void
}) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const totals = finance(statement)
  const latest = ledger(statement).slice(-5).reverse()
  const commitments = totals.payments + totals.reimbursements
  const used = totals.spent + commitments
  const utilization = totals.allocated ? Math.round(used / totals.allocated * 100) : 0

  return <div className="demo-dashboard">
    <section className="demo-balance">
      <div><h2>Recorded balance</h2><strong>{money(totals.balances.Cash + totals.balances.GCash)}</strong></div>
      <dl><div><dt>Cash</dt><dd>{money(totals.balances.Cash)}</dd></div>
        <div><dt>GCash</dt><dd>{money(totals.balances.GCash)}</dd></div>
        <div><dt>Projected remaining</dt><dd>{money(totals.projected)}</dd></div></dl>
    </section>
    <section className="demo-panel demo-budget">
      <div className="demo-actions"><h2>Budget utilization</h2><button className="demo-link" onClick={openAllocation}>View allocation</button></div>
      <p><strong>{money(used)}</strong> used or committed of {money(totals.allocated)}</p>
      <progress max={100} value={Math.max(0, Math.min(100, utilization))} aria-label="Budget utilized" />
      <p className={totals.available < 0 ? 'demo-error' : ''}>
        {money(Math.abs(totals.available))} {totals.available < 0 ? 'over budget' : 'available'}
      </p>
    </section>
    <section className="demo-panel demo-activity">
      <div className="demo-actions"><h2>Recent activity</h2><button className="demo-link" onClick={openLedger}>Open ledger</button></div>
      {latest.length ? <ul>{latest.map(({ entry }) => (
        <li key={entry.id}><div><strong>{entry.items.map(({ name }) => name).join(' / ')}</strong>
          <span>{entry.day} · {entry.reverses ? 'Reversal' : entry.kind}</span></div><strong>{money(amount(entry))}</strong></li>
      ))}</ul> : <p>No transactions in this statement yet.</p>}
    </section>
    <section className="demo-panel demo-flow">
      <h2 className="demo-flow-heading">Money and commitments</h2>
      <button type="button" className="demo-mobile-flow-toggle" aria-expanded={detailsOpen} aria-controls="dashboard-money-breakdown"
        onClick={() => setDetailsOpen(!detailsOpen)}>Money and commitments</button>
      <dl id="dashboard-money-breakdown" className={detailsOpen ? 'is-open' : ''}><div><dt>Funds received</dt><dd>{money(totals.received)}</dd></div>
        <div><dt>Expenses paid</dt><dd>{money(totals.spent)}</dd></div>
        <div><dt>Outstanding payments</dt><dd>{money(totals.payments)}</dd></div>
        <div><dt>Reimbursements owed</dt><dd>{money(totals.reimbursements)}</dd></div>
        <div><dt>Unallocated budget</dt><dd>{money(totals.unallocated)}</dd></div></dl>
    </section>
  </div>
}
