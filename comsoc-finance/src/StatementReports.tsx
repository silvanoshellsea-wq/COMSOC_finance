import { money } from './api'
import { finance, movements } from './statementModel'
import type { Statement } from './statementModel'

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

export default function StatementReports({ statement, download, openEvent }: {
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
