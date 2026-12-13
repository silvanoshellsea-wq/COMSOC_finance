import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finance, ledger, parseMoney, postEntry, receiptItems, stampCreator, worksheet } from '../src/lib/statementModel.ts'

function updateStatement(statements, id, update) {
  return statements.map((statement) => statement.id === id ? update(statement) : statement)
}

const demoStatements = [
  { id: 'semester', name: '2nd Semester Financial Statement', year: '2026–2027', description: 'Sample semester records',
    archived: false, opening: { Cash: 200000, GCash: 100000 }, entries: [],
    events: [{ id: 'academic', name: 'Academic Competition', budget: 180000,
      categories: ['Materials', 'Food and Beverages', 'Prizes'],
      plans: [{ id: 'food', category: 'Food and Beverages', name: 'Lunch', quantity: 10, price: 11000, cancelled: false }] }] },
  { id: 'ccs', name: 'CCS Days Financial Statement', year: '2026–2027', description: 'Independent sample statement',
    archived: false, opening: { Cash: 70000, GCash: 50000 }, entries: [],
    events: [{ id: 'sports', name: 'Sports Festival', budget: 90000, categories: ['Venue', 'Equipment'], plans: [] }] },
]

const entry = {
  id: 'purchase', day: '2026-11-14', eventId: 'academic', category: 'Materials',
  items: [{ name: 'Vellum Board', quantity: 2, price: 5000 }],
  kind: 'Expense', status: 'Paid', account: 'Cash', person: 'Procurement Officer', notes: '',
}

test('paid items can draw from different accounts inside one Ledger expense', () => {
  const [semester] = demoStatements
  const split = { ...entry, items: [...entry.items, { name: 'Tape', quantity: 1, price: 2500, account: 'GCash' }] }
  const posted = postEntry(semester, split)
  assert.deepEqual(finance(posted).balances, { Cash: 190000, GCash: 97500 })
  assert.equal(finance(posted, 'academic').spent, 12500)
  const reversed = { ...posted, entries: [...posted.entries, { ...split, id: 'undo', reverses: split.id }] }
  assert.deepEqual(finance(reversed).balances, semester.opening)
})

test('items in one transaction can be charged to different events', () => {
  const [semester] = demoStatements
  const both = { ...semester, events: [...semester.events, { id: 'night', name: 'CCS Night', budget: 50000, categories: ['Food'], plans: [] }] }
  const mixed = { ...entry, status: 'To Pay', items: [...entry.items,
    { name: 'Jollibee', quantity: 1, price: 30000, eventId: 'night', category: 'Food' }] }
  const posted = postEntry(both, mixed)
  assert.equal(finance(posted, 'academic').payments, 10000)
  assert.equal(finance(posted, 'night').payments, 30000)
  assert.deepEqual(worksheet(posted, both.events[1]).map(({ actuals }) => actuals[0].item.name), ['Jollibee'])
  const paid = postEntry(posted, { ...mixed, id: 'pay', status: 'Paid', kind: 'Payment', settles: mixed.id })
  assert.equal(finance(paid, 'night').spent, 30000)
  assert.equal(finance(paid, 'academic').spent, 10000)
  assert.throws(() => postEntry(both, { ...mixed, items: [{ ...mixed.items[1], category: 'Prizes' }] }), /category/)
})

test('one Ledger transaction can hold several receipts, each covering selected items', () => {
  const [semester] = demoStatements
  const file = new File(['sample'], 'receipt.png', { type: 'image/png' })
  const items = [...entry.items,
    { name: 'Tape', quantity: 1, price: 500 }, { name: 'Marker', quantity: 1, price: 250 }]
  const receipts = [{ id: 'a', file, items: [0, 2] }, { id: 'b', file, items: [1] }]
  const posted = postEntry(semester, { ...entry, items, receipts })
  assert.deepEqual(posted.entries[0].receipts.map((receipt) => receiptItems(posted.entries[0], receipt).map(({ name }) => name)),
    [['Vellum Board', 'Marker'], ['Tape']])
  assert.throws(() => postEntry(semester, { ...entry, receipts: [{ id: 'c', file, items: [] }] }), /select at least one/i)
  const many = Array.from({ length: 11 }, (_, index) => ({ id: String(index), file, items: [0] }))
  assert.throws(() => postEntry(semester, { ...entry, receipts: many }), /up to 10/i)
})

test('only entries new to a save are credited to the saving user', () => {
  const [semester] = demoStatements
  const before = postEntry(semester, { ...entry, createdBy: 'treasurer' })
  const after = stampCreator(postEntry(before, { ...entry, id: 'second', createdBy: 'treasurer' }), before, 'auditor')
  assert.deepEqual(after.entries.map(({ createdBy }) => createdBy), ['treasurer', 'auditor'])
})

test('item-based event allocation rolls up active plans while Ledger activity drives spending', () => {
  const [semester] = demoStatements
  const event = { ...semester.events[0], budget: null }
  const statement = { ...semester, events: [event] }
  assert.equal(finance(statement, event.id).allocated, 110000)
  assert.equal(finance(statement, event.id).spent, 0)
  const posted = postEntry(statement, entry)
  assert.equal(finance(posted, event.id).allocated, 110000)
  assert.equal(finance(posted, event.id).available, 100000)
  const cancelled = { ...posted, events: [{ ...event, plans: event.plans.map((plan) => ({ ...plan, cancelled: true })) }] }
  assert.equal(finance(cancelled, event.id).allocated, 0)
  assert.equal(finance(cancelled, event.id).spent, 10000)
})

test('Ledger posts one purchase to its event and account, with no change to another statement', () => {
  const [semester, ccs] = demoStatements
  const updated = updateStatement(demoStatements, semester.id, (state) => postEntry(state, entry))
  const event = updated[0].events[0]
  assert.deepEqual(finance(updated[0]).balances, { Cash: 190000, GCash: 100000 })
  assert.equal(finance(updated[0], event.id).spent, 10000)
  assert.equal(finance(updated[0], event.id).available, 170000)
  assert.equal(worksheet(updated[0], event).find(({ actuals }) => actuals.length).actuals[0].entry.id, entry.id)
  assert.deepEqual(ledger(updated[0])[0].balances, { Cash: 190000, GCash: 100000 })
  assert.strictEqual(updated[1], ccs)
  assert.deepEqual(finance(updated[1]), finance(ccs))
  assert.throws(() => postEntry(ccs, entry), /event from this statement/)
})

test('explicit planning links preserve estimates and count actual purchases only once', () => {
  const [semester] = demoStatements
  const actual = { ...entry, category: 'Food and Beverages',
    items: [{ name: 'Ten meals', quantity: 10, price: parseMoney('105'), planId: 'food' }] }
  const statement = postEntry(semester, actual)
  const [{ plan, actuals }] = worksheet(statement, statement.events[0])
  assert.equal(actuals.length, 1)
  assert.equal(plan.quantity * plan.price - actuals[0].item.quantity * actuals[0].item.price, 5000)
  assert.equal(finance(statement).spent, 105000)
  assert.throws(() => postEntry(semester, { ...actual, category: 'Materials' }), /active planned item/)
})

test('personal funds, settlement, transfer, and reversal use actual cash movements only', () => {
  const [semester] = demoStatements
  const obligation = { ...entry, status: 'To Reimburse', account: 'Personal Funds' }
  const outstanding = postEntry(semester, obligation)
  assert.equal(finance(outstanding).reimbursements, 10000)
  assert.equal(finance(outstanding).balances.Cash, semester.opening.Cash)
  const payment = { ...entry, id: 'payment', kind: 'Reimbursement', account: 'GCash', settles: entry.id }
  const settled = postEntry(outstanding, payment)
  assert.equal(finance(settled).spent, 10000)
  assert.equal(finance(settled).reimbursements, 0)
  assert.equal(finance(settled).balances.GCash, 90000)
  assert.throws(() => postEntry(settled, { ...payment, id: 'duplicate' }), /outstanding expense/)
  const transfer = postEntry(settled, { ...entry, id: 'transfer', kind: 'Transfer' })
  assert.deepEqual(finance(transfer).balances, { Cash: 190000, GCash: 100000 })
  assert.equal(finance(transfer).spent, 10000)
  const reversed = { ...transfer, entries: [...transfer.entries,
    { ...payment, id: 'reversal', settles: undefined, reverses: 'payment' }] }
  assert.equal(finance(reversed).spent, 0)
  assert.equal(finance(reversed).reimbursements, 10000)
  assert.equal(finance(reversed).balances.GCash, 110000)
})
