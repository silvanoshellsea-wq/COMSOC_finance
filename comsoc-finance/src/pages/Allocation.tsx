import type { Event } from '../lib/statementModel'
import { ContextMenu } from '../components/ContextMenu'
import type { MenuAt } from '../components/ContextMenu'
import { Dialog } from '../components/Dialog'
import { Sheet } from '../components/Sheet'
import { money, value } from '../lib/format'
import { finance, itemAllocation, itemCategory, itemEvent, parseMoney, worksheet } from '../lib/statementModel'
import type { Change, Plan, Statement } from '../lib/statementModel'
import { useId, useState } from 'react'
import type { FormEvent } from 'react'

type Line = ReturnType<typeof worksheet>[number]

// Confirms a delete, or explains why it is blocked. typeName asks the user to type the name first.
function DeleteDialog({ title, name, what, blocked, typeName = false, close, remove }: {
  title: string; name: string; what: string; blocked: string; typeName?: boolean; close: () => void; remove: () => void
}) {
  const [typed, setTyped] = useState('')
  return <Dialog title={title} close={close}>{(dismiss) => blocked
    ? <div className="grid gap-4"><p>{blocked}</p><div className="demo-actions"><button type="button" onClick={dismiss}>Close</button></div></div>
    : <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); remove(); dismiss() }}>
      <p>This permanently deletes <strong>{name}</strong>{what}. It can't be undone.</p>
      {typeName && <label>Type <strong>{name}</strong> to confirm<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>}
      <div className="demo-actions">
        <button className="demo-danger" disabled={typeName && typed.trim() !== name.trim()}>Delete</button>
        <button type="button" onClick={dismiss}>Cancel</button>
      </div>
    </form>}</Dialog>
}

// Transactions keep pointing at their event and allotted item, so those can't be deleted while used.
const eventUses = (statement: Statement, id: string) => statement.entries.filter((entry) =>
  entry.eventId === id || entry.items.some((item) => itemEvent(entry, item) === id)).length
const planUses = (statement: Statement, id: string) => statement.entries.filter((entry) =>
  entry.items.some((item) => item.planId === id)).length
const transactions = (count: number) => count + (count === 1 ? ' transaction' : ' transactions')

// On phones the floating + button does the add action instead.
function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="demo-primary demo-phone-hide" aria-haspopup="dialog" onClick={onClick}>+ {label}</button>
}

export function Allocation({ statement, change, edit, eventId, openEvent, openLedger, startAdding = false }: {
  statement: Statement; change: Change; edit: boolean; eventId: string;
  openEvent: (id: string) => void; openLedger: (eventId: string, entryId?: string) => void; startAdding?: boolean
}) {
  const [adding, setAdding] = useState(startAdding && edit && !eventId)
  const [error, setError] = useState('')
  const [menu, setMenu] = useState<{ at: MenuAt; event: Event }>()
  const [deleting, setDeleting] = useState<Event>()
  const event = statement.events.find((row) => row.id === eventId)
  if (event) return <Worksheet key={event.id} event={event} statement={statement} change={change}
    edit={edit} back={() => openEvent('')} openLedger={(id) => openLedger(event.id, id)} startAdding={startAdding} />

  function addEvent(e: FormEvent<HTMLFormElement>, dismiss: () => void) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    try {
      const name = value(data, 'name')
      if (!name) throw new Error('Enter an event name.')
      const budget = value(data, 'budget')
      const created = { id: crypto.randomUUID(), name, budget: budget ? parseMoney(budget) : null, categories: [], plans: [] }
      change((current) => ({ ...current, events: [...current.events, created] }))
      dismiss()
      openEvent(created.id)
    } catch (failure) { setError((failure as Error).message) }
  }

  return <div className="grid gap-4">
    <div className="demo-page-head">
      <h2>Events</h2>
      {edit && <AddButton label="Add event" onClick={() => { setError(''); setAdding(true) }} />}
    </div>
    <Sheet title="Final Allocation" columns={['Event', 'Allocated', 'Spent', 'To Pay', 'Available']} phone={['Event', 'Available']}
      rows={statement.events.map((event) => {
        const totals = finance(statement, event.id)
        return { id: event.id, open: () => openEvent(event.id), menu: edit ? (at) => setMenu({ at, event }) : undefined, cells: [<button key="event" className="demo-link" onClick={() => openEvent(event.id)}>{event.name}</button>,
          money(totals.allocated), money(totals.spent), money(totals.payments + totals.reimbursements), money(totals.available)] }
      })} />
    {menu && <ContextMenu at={menu.at} close={() => setMenu(undefined)} actions={[
      { label: 'Open', run: () => openEvent(menu.event.id) },
      { label: 'Delete event', danger: true, run: () => setDeleting(menu.event) },
    ]} />}
    {deleting && <DeleteDialog title="Delete event?" name={deleting.name} typeName close={() => setDeleting(undefined)}
      what={deleting.plans.length ? ' and its ' + deleting.plans.length + ' allotted item' + (deleting.plans.length === 1 ? '' : 's') : ''}
      blocked={eventUses(statement, deleting.id) ? transactions(eventUses(statement, deleting.id)) + ' are charged to ' + deleting.name +
        '. Charge their items to another event first (Ledger, open the transaction, Edit transaction, Charged to). Reversed transactions keep their event, so an event with one can\'t be deleted.' : ''}
      remove={() => change((current) => ({ ...current, events: current.events.filter(({ id }) => id !== deleting.id) }))} />}
    {edit && adding && <Dialog title="Add event" close={() => setAdding(false)}>{(dismiss) =>
      <form className="demo-form" onSubmit={(e) => addEvent(e, dismiss)}>
        <label>Event name<input name="name" required maxLength={120} /></label>
        <label>Approved budget cap (PHP, optional)<input name="budget" inputMode="decimal" /></label>
        <p className="demo-span">Leave the cap blank to build the event allocation by adding items.</p>
        {error && <p className="demo-error demo-span" role="alert">{error}</p>}
        <div className="demo-actions demo-span"><button className="demo-primary">Create event</button>
          <button type="button" onClick={dismiss}>Cancel</button></div>
      </form>
    }</Dialog>}
  </div>
}

function Worksheet({ event, statement, change, edit, back, openLedger, startAdding }: {
  event: Event; statement: Statement; change: Change; edit: boolean; back: () => void; openLedger: (id?: string) => void; startAdding: boolean
}) {
  const [adding, setAdding] = useState(startAdding && edit)
  const [editing, setEditing] = useState<Plan>()
  const totals = finance(statement, event.id)
  const allotted = itemAllocation(event)
  const unassigned = event.budget === null ? null : event.budget - allotted
  const lines = worksheet(statement, event)
  const reversed = new Set(statement.entries.flatMap((entry) => entry.reverses ? [entry.reverses] : []))
  const settledIds = new Set(statement.entries.filter((entry) => entry.settles && !reversed.has(entry.id)).map((entry) => entry.settles))
  const editEvent = (update: (event: Event) => Event) => change((current) => ({
    ...current, events: current.events.map((candidate) => candidate.id === event.id ? update(candidate) : candidate),
  }))
  const [viewing, setViewing] = useState('')
  const [menu, setMenu] = useState<{ at: MenuAt; plan: Plan; id: string }>()
  const [deleting, setDeleting] = useState<Plan>()
  const [deletingEvent, setDeletingEvent] = useState(false)
  const paid = (entry: Line['actuals'][number]['entry']) => entry.status === 'Paid' || settledIds.has(entry.id)
  const rows = lines.map((line) => {
    const { plan, actuals } = line
    const allocated = plan && !plan.cancelled ? plan.quantity * plan.price : 0
    let spent = 0
    let toPay = 0
    for (const { entry, item } of actuals) {
      if (paid(entry)) spent += item.quantity * item.price
      else toPay += item.quantity * item.price
    }
    return { ...line, id: plan?.id ?? actuals[0].entry.id + '-' + actuals[0].index, name: plan?.name ?? actuals[0].item.name,
      allocated, spent, toPay, available: allocated - spent - toPay }
  })
  const shown = rows.find(({ id }) => id === viewing)

  return <div className="grid gap-4">
    <button type="button" className="demo-link justify-self-start" onClick={back}>← All events</button>
    <div className="demo-page-head">
      <h2>{event.name}</h2>
      <div className="demo-actions">
        <button type="button" onClick={() => openLedger()}>View in Ledger</button>
        {edit && <button type="button" className="demo-link demo-danger" onClick={() => setDeletingEvent(true)}>Delete event</button>}
        {edit && <AddButton label="Add allotted item" onClick={() => setAdding(true)} />}
      </div>
    </div>
    <section className="demo-panel grid gap-3">
      <dl className="demo-ledger-summary">
        <div><dt>Event budget</dt><dd>{money(totals.allocated)}</dd></div>
        <div><dt>Spent</dt><dd>{money(totals.spent)}</dd></div>
        <div><dt>To Pay</dt><dd>{money(totals.payments + totals.reimbursements)}</dd></div>
        <div><dt>Available</dt><dd className={totals.available < 0 ? 'demo-error' : undefined}>{money(totals.available)}</dd></div>
      </dl>
      <p className={unassigned !== null && unassigned < 0 ? 'demo-error' : 'demo-notice'}>
        {unassigned === null ? 'This event’s allocation is the sum of its allotted items.' :
          money(allotted) + ' allotted to items. ' + (unassigned === 0 ? 'Event budget fully allotted.' :
            unassigned > 0 ? money(unassigned) + ' left to allot.' : money(-unassigned) + ' over the event budget.')}
      </p>
    </section>
    <Sheet title={event.name + ' allocation breakdown'} columns={['Allotted Item', 'Category', 'Allocated', 'Spent', 'To Pay', 'Available']}
      phone={['Allotted Item', 'Available']} numeric={['Available']}
      rows={rows.map(({ id, plan, actuals, name, allocated, spent, toPay, available }) => {
        return { id, open: () => setViewing(id), menu: edit && plan ? (at) => setMenu({ at, plan, id }) : undefined, cells: [
          <button key="name" type="button" className="demo-link" aria-haspopup="dialog" title="Show items bought under this allotted item"
            onClick={() => setViewing(id)}>{name}{plan?.cancelled && <> · Cancelled</>}{!plan && <> · Unplanned</>}</button>,
          plan?.category ?? itemCategory(actuals[0].entry, actuals[0].item),
          money(allocated), money(spent), money(toPay), <span key="available" className={available < 0 ? 'demo-error' : undefined}>{money(available)}</span>,
        ] }
      })} />
    {menu && <ContextMenu at={menu.at} close={() => setMenu(undefined)} actions={[
      { label: 'Show items bought', run: () => setViewing(menu.id) },
      ...(menu.plan.cancelled ? [] : [{ label: 'Edit allotted item', run: () => { setEditing(menu.plan); setAdding(true) } }]),
      { label: 'Delete allotted item', danger: true, run: () => setDeleting(menu.plan) },
    ]} />}
    {deleting && <DeleteDialog title="Delete allotted item?" name={deleting.name} what={' from ' + event.name} close={() => setDeleting(undefined)}
      blocked={planUses(statement, deleting.id) ? transactions(planUses(statement, deleting.id)) + ' bought items under ' + deleting.name +
        '. Use Cancel item instead, or link those items elsewhere first (Ledger, open the transaction, Edit transaction, Charged to).' : ''}
      remove={() => editEvent((current) => ({ ...current, plans: current.plans.filter(({ id }) => id !== deleting.id) }))} />}
    {deletingEvent && <DeleteDialog title="Delete event?" name={event.name} typeName close={() => setDeletingEvent(false)}
      what={event.plans.length ? ' and its ' + event.plans.length + ' allotted item' + (event.plans.length === 1 ? '' : 's') : ''}
      blocked={eventUses(statement, event.id) ? transactions(eventUses(statement, event.id)) + ' are charged to ' + event.name +
        '. Charge their items to another event first (Ledger, open the transaction, Edit transaction, Charged to).' : ''}
      remove={() => { back(); change((current) => ({ ...current, events: current.events.filter(({ id }) => id !== event.id) })) }} />}
    {shown && <Dialog title={shown.name + (shown.plan ? ' · items bought' : ' · unplanned purchase')} close={() => setViewing('')}>{() =>
      <div className="grid gap-4">
        <dl className="demo-ledger-summary">
          <div><dt>Allocated</dt><dd>{money(shown.allocated)}</dd></div>
          <div><dt>Spent</dt><dd>{money(shown.spent)}</dd></div>
          <div><dt>To Pay</dt><dd>{money(shown.toPay)}</dd></div>
          <div><dt>Available</dt><dd className={shown.available < 0 ? 'demo-error' : undefined}>{money(shown.available)}</dd></div>
        </dl>
        {shown.actuals.length ? <Sheet title={'Items bought under ' + shown.name}
          columns={['Item', 'Price']}
          rows={shown.actuals.map(({ entry, item, index }) => ({ id: entry.id + '-' + index, open: () => openLedger(entry.id), cells: [
            item.name, money(item.quantity * item.price),
          ] }))} />
          : <p>No items bought under this allotted item yet. When adding an expense for {event.name}, choose
            {' '}<strong>{shown.name}</strong> in the item's <strong>Allotted item</strong> dropdown.</p>}
        {edit && shown.plan && !shown.plan.cancelled && (() => {
          const plan = shown.plan
          return <div className="demo-actions">
            <button type="button" onClick={() => { setViewing(''); setEditing(plan); setAdding(true) }}>Edit allotted item</button>
            <button type="button" className="demo-link" onClick={() => {
              setViewing('')
              editEvent((current) => ({ ...current, plans: current.plans.map((row) => row.id === plan.id ? { ...row, cancelled: true } : row) }))
            }}>Cancel item</button>
            <button type="button" className="demo-link demo-danger" onClick={() => { setViewing(''); setDeleting(plan) }}>Delete</button>
          </div>
        })()}
      </div>
    }</Dialog>}
    {edit && adding && <PlanDialog event={event} editing={editing}
      remaining={unassigned === null ? null : unassigned + (editing ? editing.quantity * editing.price : 0)}
      lockCategory={Boolean(editing && lines.find((line) => line.plan?.id === editing.id)?.actuals.length)}
      close={() => { setAdding(false); setEditing(undefined) }} save={(plan) => editEvent((current) => ({
        ...current,
        categories: current.categories.includes(plan.category) ? current.categories : [...current.categories, plan.category],
        plans: editing ? current.plans.map((row) => row.id === editing.id ? plan : row) : [...current.plans, plan],
      }))} />}
  </div>
}

function PlanDialog({ event, editing, remaining, lockCategory, close, save }: {
  event: Event; editing?: Plan; remaining: number | null; lockCategory: boolean; close: () => void; save: (plan: Plan) => void
}) {
  const categoriesId = useId()
  const [estimate, setEstimate] = useState(editing ? editing.quantity * editing.price : undefined)
  const [error, setError] = useState('')

  function total(data: FormData) {
    const quantity = Number(value(data, 'quantity'))
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) throw new Error('Enter a whole quantity from 1 to 999.')
    return { quantity, price: parseMoney(value(data, 'price')) }
  }

  function submit(e: FormEvent<HTMLFormElement>, dismiss: () => void) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    try {
      const name = value(data, 'name')
      const entered = value(data, 'category')
      if (!name || !entered) throw new Error('Enter an item name and category.')
      const category = event.categories.find((row) => row.toLowerCase() === entered.toLowerCase()) ?? entered
      const item = total(data)
      if (remaining !== null && item.quantity * item.price > remaining) throw new Error('This item would exceed the event budget.')
      save({ id: editing?.id ?? crypto.randomUUID(), name, category, ...item, cancelled: false })
      dismiss()
    } catch (failure) { setError((failure as Error).message) }
  }

  return <Dialog title={editing ? 'Edit allotted item' : 'Add allotted item'} close={close}>{(dismiss) =>
    <form className="demo-form" onSubmit={(e) => submit(e, dismiss)} onChange={(e) => {
      try {
        const { quantity, price } = total(new FormData(e.currentTarget))
        setEstimate(quantity * price)
      } catch { setEstimate(undefined) }
    }}>
      <label>Item name<input name="name" defaultValue={editing?.name} required maxLength={150} /></label>
      <label>Category<input name="category" list={categoriesId} defaultValue={editing?.category} required readOnly={lockCategory} maxLength={80} /></label>
      <datalist id={categoriesId}>{event.categories.map((category) => <option key={category} value={category} />)}</datalist>
      <label>Quantity<input name="quantity" defaultValue={editing?.quantity ?? 1} type="number" min="1" max="999" required /></label>
      <label>Allocated unit price (PHP)<input name="price" defaultValue={editing ? (editing.price / 100).toFixed(2) : ''} inputMode="decimal" required /></label>
      <output className="demo-span">Allocated total <strong>{estimate === undefined ? '—' : money(estimate)}</strong></output>
      {remaining !== null && <p className="demo-span" role="status">
        {estimate !== undefined && estimate > remaining
          ? <span className="demo-error">Over the allotted budget by {money(estimate - remaining)}.</span>
          : estimate === remaining ? 'This item fully allots the event budget.'
            : money(Math.max(0, remaining - (estimate ?? 0))) + (estimate === undefined ? ' available to allot.' : ' left to allot after saving.')}
      </p>}
      {error && <p className="demo-error demo-span" role="alert">{error}</p>}
      <div className="demo-actions demo-span"><button className="demo-primary">{editing ? 'Save changes' : 'Add item'}</button>
        <button type="button" onClick={dismiss}>Cancel</button></div>
    </form>
  }</Dialog>
}
