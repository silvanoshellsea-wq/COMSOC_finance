import { Dialog } from '../components/Dialog'
import { money, value } from '../lib/format'
import { finance, parseMoney } from '../lib/statementModel'
import type { Statement } from '../lib/statementModel'
import { useState } from 'react'
import type { FormEvent } from 'react'

export type WorkspaceAction = { kind: 'create' } | { kind: 'edit' | 'rename' | 'delete'; id: string }

export function Workspaces({ statements, edit, open, create, change, remove }: {
  statements: Statement[]; edit: boolean; open: (id: string) => void;
  create: (statement: Statement) => void; change: (id: string, update: (statement: Statement) => Statement) => void;
  remove: (id: string) => void
}) {
  const [action, setAction] = useState<WorkspaceAction>()
  const [error, setError] = useState('')
  const target = action && 'id' in action ? statements.find(({ id }) => id === action.id) : undefined
  const title = action ? { create: 'New financial statement', edit: 'Edit statement', rename: 'Rename statement', delete: 'Delete statement' }[action.kind] : ''

  function start(next: WorkspaceAction) {
    setError('')
    setAction(next)
  }

  function save(e: FormEvent<HTMLFormElement>, dismiss: () => void) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    try {
      if (action?.kind === 'rename' && target) {
        const name = value(data, 'name')
        if (!name) throw new Error('Enter a statement name.')
        change(target.id, (current) => ({ ...current, name }))
      } else {
        const year = value(data, 'year')
        const description = value(data, 'description')
        if (!year) throw new Error('Enter an academic year.')
        if (action?.kind === 'create') {
          const name = value(data, 'name')
          if (!name) throw new Error('Enter a statement name.')
          create({ id: crypto.randomUUID(), name, year, description, archived: false, events: [], entries: [],
            opening: { Cash: parseMoney(value(data, 'cash') || '0'), GCash: parseMoney(value(data, 'gcash') || '0') } })
        } else if (target) {
          change(target.id, (current) => ({ ...current, year, description, archived: value(data, 'status') === 'Archived' }))
        }
      }
      dismiss()
    } catch (failure) { setError((failure as Error).message) }
  }

  return <>
    <header className="demo-chooser-heading demo-workspace-heading">
      <div><h1>Financial Workspaces</h1></div>
      {edit && <button type="button" className="demo-primary demo-icon" title="Create financial statement" aria-label="Create financial statement"
        aria-haspopup="dialog" onClick={() => start({ kind: 'create' })}><span aria-hidden="true">+</span></button>}
    </header>
    <ul className="demo-folder-list">
      {statements.map((row) => {
        const totals = finance(row)
        return <li className="demo-folder-row" key={row.id}>
          <button type="button" className="demo-folder-open" aria-label={'Open ' + row.name} onClick={() => open(row.id)}>
            <span className="demo-folder-icon" aria-hidden="true" />
            <span className="demo-folder-name"><strong>{row.name}</strong><span>{row.year}{row.description && ' · ' + row.description}</span></span>
            <span className="demo-folder-balances">Cash {money(totals.balances.Cash)} <span>GCash {money(totals.balances.GCash)}</span></span>
            <span className="demo-status">{row.archived ? 'Archived' : 'Active'}</span>
          </button>
          {edit && <details className="demo-folder-options" name="statement-options" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
          }} onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.currentTarget.open = false
              event.currentTarget.querySelector('summary')?.focus()
            }
          }}>
            <summary title="Statement options" aria-label={'Options for ' + row.name}>⋯</summary>
            <div className="demo-folder-menu">{(['edit', 'rename', 'delete'] as const).map((kind) =>
              <button type="button" key={kind} className={kind === 'delete' ? 'demo-delete-option' : undefined} onClick={(event) => {
                const details = event.currentTarget.closest('details')
                if (details) {
                  details.open = false
                  details.querySelector('summary')?.focus()
                }
                start({ kind, id: row.id })
              }}>{kind === 'edit' ? 'Edit' : kind === 'rename' ? 'Rename' : 'Delete'}</button>
            )}</div>
          </details>}
        </li>
      })}
      {!statements.length && <li className="demo-panel">No saved statements.</li>}
    </ul>
    {edit && action && <Dialog title={title} close={() => setAction(undefined)}>{(dismiss) =>
      action.kind === 'delete' && target ? <div className="grid gap-4">
        <p>Remove <strong>{target.name}</strong> from saved workspaces?</p>
        <div className="demo-actions">
          <button type="button" className="demo-danger" onClick={() => { remove(target.id); dismiss() }}>Delete statement</button>
          <button type="button" onClick={dismiss}>Cancel</button>
        </div>
      </div> : <form className="demo-form" onSubmit={(e) => save(e, dismiss)}>
        {action.kind !== 'edit' && <label>Statement name<input name="name" defaultValue={target?.name} maxLength={150} required /></label>}
        {action.kind !== 'rename' && <>
          <label>Academic year<input name="year" defaultValue={target?.year} maxLength={40} required /></label>
          <label>Description<input name="description" defaultValue={target?.description} maxLength={250} /></label>
        </>}
        {action.kind === 'create' && <>
          <label>Opening Cash (PHP)<input name="cash" inputMode="decimal" placeholder="0.00" /></label>
          <label>Opening GCash (PHP)<input name="gcash" inputMode="decimal" placeholder="0.00" /></label>
        </>}
        {action.kind === 'edit' && <label>Status<select name="status" defaultValue={target?.archived ? 'Archived' : 'Active'}>
          <option>Active</option><option>Archived</option>
        </select></label>}
        {error && <p className="demo-error demo-span" role="alert">{error}</p>}
        <div className="demo-actions demo-span">
          <button className="demo-primary">{action.kind === 'create' ? 'Create statement' : action.kind === 'rename' ? 'Rename' : 'Save changes'}</button>
          <button type="button" onClick={dismiss}>Cancel</button>
        </div>
      </form>
    }</Dialog>}
  </>
}
