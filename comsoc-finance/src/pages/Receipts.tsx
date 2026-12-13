import { ReceiptItems, ReceiptPreview, receiptLabel } from '../components/Receipts'
import { Sheet } from '../components/Sheet'
import { itemEvent } from '../lib/statementModel'
import type { Entry, Statement } from '../lib/statementModel'
import { useState } from 'react'

export function Receipts({ statement, openEntry }: { statement: Statement; openEntry: (id: string) => void }) {
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null)
  const [selectedReceipt, setSelectedReceipt] = useState('')
  const receipts = statement.entries.flatMap((entry) => (entry.receipts ?? []).map((receipt, index) =>
    ({ entry, receipt, file: receipt.file, label: receiptLabel(receipt, index),
      // A receipt belongs to the events its covered items are charged to.
      events: receipt.items.map((position) => itemEvent(entry, entry.items[position])) })))
  const entryEvents = (entry: Entry) => entry.items.map((item) => itemEvent(entry, item))
  const known = (id: string) => statement.events.some((event) => event.id === id)
  const groups = statement.events.map(({ id, name }) => ({
    id, name, receipts: receipts.filter(({ events }) => events.includes(id)),
    missing: statement.entries.filter((entry) => entryEvents(entry).includes(id) && !entry.receipts?.length && !entry.reverses),
  }))
  const unassigned = receipts.filter(({ events }) => !events.some(known))
  const unassignedMissing = statement.entries.filter((entry) => !entry.receipts?.length && !entry.reverses &&
    !entryEvents(entry).some(known))
  if (unassigned.length || unassignedMissing.length) groups.push({
    id: '', name: 'No event assigned',
    receipts: unassigned, missing: unassignedMissing,
  })
  const group = groups.find(({ id }) => id === selectedGroup)
  const receipt = group?.receipts.find(({ receipt }) => receipt.id === selectedReceipt)

  if (receipt) return <section className="demo-panel grid gap-3">
    <div className="demo-actions">
      <button className="demo-icon" title="Back to event receipts" aria-label="Back to event receipts" onClick={() => setSelectedReceipt('')}>←</button>
      <h2>{group?.name}</h2>
    </div>
    <ReceiptPreview key={receipt.receipt.id} file={receipt.file} />
    <h3 className="font-semibold">Items linked to receipt</h3>
    <ReceiptItems entry={receipt.entry} receipt={receipt.receipt} />
    <button className="demo-link" onClick={() => openEntry(receipt.entry.id)}>Open Ledger transaction</button>
  </section>

  if (group) return <section className="grid gap-3">
    <div className="demo-actions">
      <button className="demo-icon" title="Back to receipt events" aria-label="Back to receipt events" onClick={() => setSelectedGroup(null)}>←</button>
      <h2 className="font-semibold">{group.name}</h2>
    </div>
    <Sheet title={group.name + ' receipts'} columns={['Receipt', 'Transaction date', 'Person in charge']}
      rows={group.receipts.map(({ entry, receipt, label }) => ({ id: receipt.id, open: () => setSelectedReceipt(receipt.id), cells: [
        <button key="file" className="demo-link" onClick={() => setSelectedReceipt(receipt.id)}>{label}</button>, entry.day, entry.person,
      ] }))} />
    {!statement.archived && group.missing.length > 0 && <>
      <h3 className="font-semibold">Transactions without receipts</h3>
      <Sheet title="Transactions without receipts" columns={['Date', 'Items', 'Receipt']}
        rows={group.missing.map((entry) => ({ id: entry.id, open: () => openEntry(entry.id), cells: [entry.day, entry.items.map((item) => item.name).join(' / '),
          <button key="add" className="demo-link" onClick={() => openEntry(entry.id)}>Add receipt</button>,
        ] }))} />
    </>}
  </section>

  return groups.length ? <ul className="demo-folder-list">
    {groups.map((group) => <li className="demo-folder-row" key={group.id}>
      <button className="demo-folder-open" onClick={() => setSelectedGroup(group.id)}>
        <span className="demo-folder-icon" aria-hidden="true" />
        <span className="demo-folder-name"><strong>{group.name}</strong></span>
        <span className="demo-status">{group.receipts.length} {group.receipts.length === 1 ? 'receipt' : 'receipts'}</span>
      </button>
    </li>)}
  </ul> : <p className="demo-panel">No events or receipts in this statement.</p>
}
