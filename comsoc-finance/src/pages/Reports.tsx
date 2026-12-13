import { receiptNames } from '../components/Receipts'
import { downloadCsv } from '../lib/csv'
import { money } from '../lib/format'
import { amount, finance, ledger, movements, itemCategory, itemEvent } from '../lib/statementModel'
import type { Statement } from '../lib/statementModel'

function movementByMonth(statement: Statement) {
  const months = new Map<string, { incoming: number; outgoing: number }>()
  for (const entry of statement.entries) {
    const { Cash, GCash } = movements(entry)
    const net = Cash + GCash
    if (!net) continue
    const month = entry.day.slice(0, 7)
    const row = months.get(month) ?? { incoming: 0, outgoing: 0 }
    if (net > 0) row.incoming += net
    else row.outgoing -= net
    months.set(month, row)
  }
  return [...months].sort(([a], [b]) => a.localeCompare(b)).slice(-6)
}

const width = (amount: number, scale: number) => (amount / Math.max(1, scale)) * 100 + '%'
const monthFormat = new Intl.DateTimeFormat('en-PH', { month: 'short', year: 'numeric', timeZone: 'UTC' })

export function Reports({ statement, download, openEvent }: {
  statement: Statement; download: () => void; openEvent: (id: string) => void
}) {
  const totals = finance(statement)
  const months = movementByMonth(statement)
  const monthlyScale = Math.max(0, ...months.flatMap(([, row]) => [row.incoming, row.outgoing]))
  const events = statement.events.map((event) => {
    const amounts = finance(statement, event.id)
    return { event, amounts, owed: amounts.payments + amounts.reimbursements }
  })
  const budgetScale = Math.max(0, ...events.flatMap(({ amounts, owed }) => [amounts.allocated, amounts.spent + owed]))

  return <div className="statement-reports">
    <section className="demo-panel report-summary">
      <div className="demo-actions justify-between">
        <div><h2>Consolidated statement</h2><p>{statement.year}</p></div>
        <button className="demo-primary" onClick={download}>↓ Download CSV</button>
      </div>
      <dl className="report-overview">
        <div><dt>Cash + GCash</dt><dd>{money(totals.balances.Cash + totals.balances.GCash)}</dd></div>
        <div><dt>Projected remaining</dt><dd>{money(totals.projected)}</dd></div>
        <div><dt>Cash</dt><dd>{money(totals.balances.Cash)}</dd></div>
        <div><dt>GCash</dt><dd>{money(totals.balances.GCash)}</dd></div>
        <div><dt>Funds received</dt><dd>{money(totals.received)}</dd></div>
        <div><dt>Expenses paid</dt><dd>{money(totals.spent)}</dd></div>
      </dl>
    </section>
    <section className="demo-panel report-chart">
      <h2>Monthly cash flow</h2>
      {months.length ? <>
        <p>Last {months.length} {months.length === 1 ? 'month' : 'months'} with activity, excluding transfers between accounts.</p>
        <ul className="report-series">
          {months.map(([month, row]) => <li key={month}>
            <strong>{monthFormat.format(new Date(month + '-01T00:00:00Z'))}</strong>
            {(['incoming', 'outgoing'] as const).map((key) => (
              <div className="report-series-row" key={key}>
                <span>{key === 'incoming' ? 'In' : 'Out'}</span>
                <div className="report-track" aria-hidden="true"><span className={'report-bar ' + key} style={{ width: width(row[key], monthlyScale) }} /></div>
                <span>{money(row[key])}</span>
              </div>
            ))}
          </li>)}
        </ul>
      </> : <p>No cash movements recorded yet.</p>}
    </section>
    <section className="demo-panel report-chart">
      <h2>Event budget progress</h2>
      {events.length ? <ul className="report-series">{events.map(({ event, amounts, owed }) => (
        <li key={event.id}>
          <button className="demo-link" onClick={() => openEvent(event.id)}>{event.name}</button>
          <div className="report-series-row">
            <span>Budget</span>
            <div className="report-track" aria-hidden="true"><span className="report-bar allocated" style={{ width: width(amounts.allocated, budgetScale) }} /></div>
            <span>{money(amounts.allocated)}</span>
          </div>
          <div className="report-series-row">
            <span>Used</span>
            <div className="report-track" aria-hidden="true">
              <span className="report-bar outgoing" style={{ width: width(amounts.spent, budgetScale) }} />
              <span className="report-bar owed" style={{ width: width(owed, budgetScale) }} />
            </div>
            <span>{money(amounts.spent + owed)}</span>
          </div>
          <p className={amounts.available < 0 ? 'demo-error' : undefined}>
            {money(amounts.spent)} paid · {money(owed)} due · {money(Math.abs(amounts.available))} {amounts.available < 0 ? 'over budget' : 'available'}
          </p>
        </li>
      ))}</ul> : <p>No event budgets yet.</p>}
    </section>
  </div>
}


export function exportStatement(statement: Statement) {
  const totals = finance(statement)
  const php = (centavos: number) => centavos / 100
  const events = new Map(statement.events.map(({ id, name }) => [id, name]))
  const entries = ledger(statement)
  const name = statement.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'statement'
  downloadCsv(name + '-consolidated.csv', [
    ['Consolidated Financial Statement', statement.name],
    ['Academic year', statement.year],
    ['Data source', 'Saved workspace'],
    [],
    ['Financial Summary', 'PHP'],
    ['Opening Cash', php(statement.opening.Cash)], ['Opening GCash', php(statement.opening.GCash)],
    ['Recorded Cash', php(totals.balances.Cash)], ['Recorded GCash', php(totals.balances.GCash)],
    ['Funds received', php(totals.received)], ['Expenses paid', php(totals.spent)],
    ['Outstanding payments', php(totals.payments)], ['Reimbursements owed', php(totals.reimbursements)],
    ['Total allocated', php(totals.allocated)], ['Unallocated budget', php(totals.unallocated)],
    ['Available event budget', php(totals.available)], ['Projected remaining', php(totals.projected)],
    [],
    ['Final Allocation'],
    ['Event', 'Allocated (PHP)', 'Spent (PHP)', 'To Pay (PHP)', 'Available (PHP)'],
    ...statement.events.map((event) => {
      const total = finance(statement, event.id)
      return [event.name, php(total.allocated), php(total.spent), php(total.payments + total.reimbursements), php(total.available)]
    }),
    [],
    ['General Ledger'],
    ['Date', 'Transaction ID', 'Event', 'Category', 'Items', 'Type', 'Payment status', 'Person in charge', 'Amount (PHP)',
      'Cash change (PHP)', 'GCash change (PHP)', 'Cash after (PHP)', 'GCash after (PHP)', 'Receipt filename', 'Notes'],
    ...entries.map(({ entry, balances }) => {
      const delta = movements(entry)
      return [
        entry.day, entry.id,
        [...new Set(entry.items.map((item) => events.get(itemEvent(entry, item)) ?? ''))].filter(Boolean).join(' / '),
        [...new Set(entry.items.map((item) => itemCategory(entry, item)))].filter(Boolean).join(' / '), entry.items.map(({ name, quantity }) => quantity + ' × ' + name).join(' / '),
        entry.reverses ? 'Reversal of ' + entry.reverses : entry.kind, entry.status, entry.person, php(amount(entry)),
        php(delta.Cash), php(delta.GCash), php(balances.Cash), php(balances.GCash), receiptNames(entry), entry.notes,
      ]
    }),
    [],
    ['Cash Reconciliation'],
    ['Date', 'Account', 'Recorded (PHP)', 'Counted (PHP)', 'Difference (PHP)', 'Notes'],
    ...(statement.counts ?? []).map((count) => [count.day, count.account, php(count.expected), php(count.actual), php(count.actual - count.expected), count.notes]),
  ])
}
