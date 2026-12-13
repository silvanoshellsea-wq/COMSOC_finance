import assert from 'node:assert/strict'
import { pbkdf2Sync, randomBytes } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'

test('hosted setup, login, and password changes use browser-derived credentials', async () => {
  const setupKey = randomBytes(32).toString('hex')
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    scriptPath: fileURLToPath(new URL('../dist/comsoc_finance/index.js', import.meta.url)),
    compatibilityDate: '2026-11-17',
    d1Databases: ['DB'],
    bindings: { SETUP_KEY: setupKey, AUTH_PEPPER: randomBytes(32).toString('hex') },
  }))
  try {
    const db = await worker.getD1Database('DB')
    const migrations = await Promise.all(['0002_finance.sql', '0003_workflows.sql'].map((name) =>
      readFile(new URL('../migrations/' + name, import.meta.url), 'utf8')))
    const tables = migrations.join('\n').match(/CREATE TABLE (?:users|sessions|auth_attempts) \([\s\S]*?\) STRICT;/g)
    assert.equal(tables?.length, 3)
    await db.batch(tables.map((sql) => db.prepare(sql)))
    const origin = 'https://workspace.test'
    const get = (path) => worker.dispatchFetch(origin + '/api/' + path)
    const post = (path, data, cookie = '') => worker.dispatchFetch(origin + '/api/' + path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(data),
    })
    const { browserPasswordDerivation: salt, setupRequired } = await (await get('session')).json()
    assert.equal(setupRequired, true)
    assert.match(salt, /^[a-f0-9]{64}$/)
    const derive = (password, username) => pbkdf2Sync(password, 'comsoc-finance:v2:' + salt + ':' + username, 600000, 32, 'sha256').toString('hex')
    const first = derive(randomBytes(24).toString('hex'), 'treasurer')
    const second = derive(randomBytes(24).toString('hex'), 'auditor')
    assert.equal((await post('setup', { key: setupKey, treasurerPassword: first, auditorPassword: second })).status, 201)
    const login = await post('login', { username: 'treasurer', password: first })
    assert.equal(login.status, 200)
    const sessionCookie = login.headers.get('Set-Cookie').split(';')[0]
    const next = derive(randomBytes(24).toString('hex'), 'treasurer')
    assert.equal((await post('password', { currentPassword: first, newPassword: next }, sessionCookie)).status, 200)
    assert.equal((await post('login', { username: 'treasurer', password: first })).status, 401)
    assert.equal((await post('login', { username: 'treasurer', password: next })).status, 200)
  } finally {
    await worker.dispose()
  }
})

test('roles, ledger, budgets, settlements, receipts and reconciliations share the same records', async () => {
  const key = randomBytes(32).toString('hex')
  const password = randomBytes(24).toString('hex')
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    scriptPath: fileURLToPath(new URL('../dist/comsoc_finance/index.js', import.meta.url)),
    compatibilityDate: '2026-11-17',
    d1Databases: ['DB'],
    r2Buckets: ['RECEIPTS'],
    bindings: { SETUP_KEY: key, D1_RECEIPTS: 'enabled' },
  }))
  try {
    const db = await worker.getD1Database('DB')
    const dir = new URL('../migrations/', import.meta.url)
    for (const file of (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()) {
      const sql = await readFile(new URL(file, dir), 'utf8')
      const statements = []
      let pending = ''
      for (const line of sql.split(/\r?\n/)) {
        pending += line + '\n'
        if (line.endsWith(';') && (!pending.trimStart().startsWith('CREATE TRIGGER') || line === 'END;')) {
          statements.push(db.prepare(pending))
          pending = ''
        }
      }
      assert.equal(pending.trim(), '')
      await db.batch(statements)
    }

    async function call(route, { data, cookie, status = 200, origin = 'http://localhost' } = {}) {
      const headers = { Origin: origin }
      if (cookie) headers.Cookie = cookie
      if (data && !(data instanceof FormData)) headers['Content-Type'] = 'application/json'
      const outgoing = new Request('http://localhost/api/' + route, {
        method: data ? 'POST' : 'GET',
        headers,
        body: data instanceof FormData ? data : data && JSON.stringify(data),
      })
      // Local dispatch bypasses the HTTP transport that would normally set the body length.
      if (data instanceof FormData) {
        const bytes = await outgoing.clone().arrayBuffer()
        outgoing.headers.set('Content-Length', String(bytes.byteLength))
      }
      const response = await worker.dispatchFetch(outgoing.url, {
        method: outgoing.method,
        headers: Object.fromEntries(outgoing.headers),
        body: data ? await outgoing.arrayBuffer() : undefined,
      })
      assert.equal(response.status, status, route + ': ' + await response.clone().text())
      return response
    }
    async function post(route, data, cookie, status = 201) {
      return (await call(route, { data, cookie, status })).json()
    }
    async function read(route, cookie) {
      return (await call(route, { cookie })).json()
    }

    await call('accounts', { status: 401 })
    await post('setup', { key, treasurerPassword: password, auditorPassword: password })
    await post('setup', { key, treasurerPassword: password, auditorPassword: password }, undefined, 409)
    async function login(username) {
      const response = await call('login', { data: { username, password } })
      const header = response.headers.get('Set-Cookie')
      assert.match(header, /HttpOnly; SameSite=Strict/)
      return header.split(';')[0]
    }
    const treasurer = await login('treasurer')
    const auditor = await login('auditor')
    assert.equal((await read('session', auditor)).user.role, 'auditor')
    await post('events', {}, auditor, 403)
    await call('events', { data: {}, cookie: treasurer, origin: 'https://other.invalid', status: 403 })
    const { id: event } = await post('events', {
      name: 'Workshop', academic_year: '2026–2027', starts_on: '2026-11-22', ends_on: '2026-11-24',
    }, treasurer)
    await post('allocations', { event_id: event, category: 'Food', amount: '2000', reason: 'Approved' }, treasurer)
    const { id: otherEvent } = await post('events', {
      name: 'Second event', academic_year: '2026–2027', starts_on: '2026-11-22', ends_on: '2026-11-22',
    }, treasurer)
    await post('event-changes', { event_id: otherEvent, name: 'Second event updated', academic_year: '2026–2027',
      starts_on: '2026-11-22', ends_on: '2026-11-22', reason: 'Updated name' }, treasurer)
    assert.equal(JSON.parse((await read('event-history', auditor))[0].previous_values).name, 'Second event')
    const transfer = { source_event: event, destination_event: otherEvent, category: 'Food', reason: 'Approved' }
    await post('allocation-transfers', { ...transfer, amount: '2000.01' }, treasurer, 400)
    await post('allocation-transfers', { ...transfer, amount: '20' }, treasurer)
    await post('allocation-transfers', { ...transfer, source_event: otherEvent, destination_event: event, amount: '20' }, treasurer)
    const planned = await post('obligations', {
      kind: 'payment', description: 'Possible purchase', category: 'Food', event_id: event,
      counterparty: 'Vendor', planned: 'yes', amount: '50',
    }, treasurer)
    assert.equal((await read('obligations', treasurer)).find((row) => row.id === planned.id).payment_status, 'planned')
    assert.equal((await read('events', treasurer)).find((row) => row.id === event).available, 200000)
    await post('obligation-status', { obligation_id: planned.id, status: 'active', reason: 'Approved' }, treasurer)
    assert.equal((await read('events', treasurer)).find((row) => row.id === event).available, 195000)
    await post('obligation-status', { obligation_id: planned.id, status: 'cancelled', reason: 'Reconsidered' }, treasurer)
    const day = '2026-11-23'
    const entry = { occurred_on: day, description: 'Test entry' }
    await post('transactions', { ...entry, kind: 'income', amount: '10000', destination_account: 'cash' }, treasurer)
    await post('transactions', { ...entry, kind: 'transfer', amount: '1000', source_account: 'cash', destination_account: 'gcash' }, treasurer)
    await post('transactions', { ...entry, kind: 'transfer', amount: '1000', source_account: 'cash', destination_account: 'cash' }, treasurer, 400)
    await post('purchases', {
      purchased_on: day, description: 'Food', vendor: 'Test vendor', kind: 'reimbursement', counterparty: 'Officer',
      category: 'Food', event_id: event, items: [{ name: 'Lunch', quantity: '13', price: '110' }],
    }, treasurer)
    const obligation = (await read('obligations', treasurer)).find((row) => row.kind === 'reimbursement')
    assert.equal(obligation.amount, 143000)
    assert.equal((await read('accounts', treasurer)).find(({ id }) => id === 'cash').balance, 900000)
    assert.equal((await read('events', treasurer)).find((row) => row.id === event).available, 57000)

    const payment = { ...entry, obligation_id: obligation.id, source_account: 'cash' }
    const { id: transaction } = await post('transactions', { ...payment, amount: '297' }, treasurer)
    await post('transactions', { ...payment, amount: '1133.01' }, treasurer, 400)
    assert.equal((await read('events', treasurer)).find((row) => row.id === event).available, 57000)
    assert.equal((await read('obligations', treasurer)).find((row) => row.id === obligation.id).outstanding, 113300)
    await post('transactions', { ...payment, amount: '1133' }, treasurer)
    assert.equal((await read('obligations', treasurer)).find((row) => row.id === obligation.id).outstanding, 0)
    assert.equal((await read('events', treasurer)).find((row) => row.id === event).paid, 143000)

    const { id: directExpense } = await post('transactions', {
      ...entry, kind: 'expense', amount: '10', source_account: 'cash', event_id: event,
    }, treasurer)
    await post('reversals', { transaction_id: directExpense, occurred_on: day, notes: 'Duplicate' }, treasurer)
    await post('reversals', { transaction_id: directExpense, occurred_on: day, notes: 'Again' }, treasurer, 400)
    assert.equal((await read('events', treasurer)).find((row) => row.id === event).paid, 143000)

    const { id: loan } = await post('loans', {
      ...entry, kind: 'loan_received', account_id: 'cash', counterparty: 'Lender', amount: '200',
    }, treasurer)
    await post('loan-repayments', { ...entry, loan_id: loan, account_id: 'cash', amount: '200.01' }, treasurer, 400)
    await post('loan-repayments', { ...entry, loan_id: loan, account_id: 'cash', amount: '200' }, treasurer)
    assert.equal((await read('loans', treasurer)).find((row) => row.id === loan).outstanding, 0)
    const { id: internalLoan } = await post('loans', {
      ...entry, kind: 'internal_loan', account_id: 'cash', destination_account: 'gcash', amount: '25',
    }, treasurer)
    await post('loan-repayments', { ...entry, loan_id: internalLoan, amount: '25' }, treasurer)
    assert.equal((await read('loans', treasurer)).find((row) => row.id === internalLoan).outstanding, 0)

    const summary = await read('summary', auditor)
    assert.equal(summary.received, 1000000)
    assert.equal(summary.paid, 143000)
    assert.equal(summary.balance, 857000)
    await post('reconciliations', { account_id: 'cash', counted_on: day, actual: '7498' }, treasurer)
    assert.equal((await read('reconciliations', auditor))[0].discrepancy, -7200)

    await post('reviews', { transaction_id: transaction, status: 'verified', notes: 'Reviewed' }, treasurer, 403)
    await post('reviews', { transaction_id: transaction, status: 'pending', notes: 'Ready for review' }, treasurer)
    await post('reviews', { transaction_id: transaction, status: 'verified', notes: 'Reviewed' }, auditor)
    assert.equal((await read('transactions', treasurer)).find(({ id }) => id === transaction).review_status, 'verified')
    const upload = new FormData()
    upload.set('transaction_id', transaction)
    upload.set('receipt', new Blob(['%PDF-1.4\n'], { type: 'application/pdf' }), 'receipt.pdf')
    const receipt = await post('receipts', upload, auditor)
    await call('receipts/' + receipt.id, { status: 401 })
    assert.equal(await (await call('receipts/' + receipt.id, { cookie: treasurer })).text(), '%PDF-1.4\n')

    const workspaceId = crypto.randomUUID()
    const workspaceEntryId = crypto.randomUUID()
    const workspace = {
      id: workspaceId, name: 'Saved statement', year: '2026–2027', description: '', archived: false,
      opening: { Cash: 100000, GCash: 0 }, events: [], entries: [{
        id: workspaceEntryId, day, eventId: '', category: '', kind: 'Expense', items: [
          { name: 'Paper', quantity: 1, price: 5000, account: 'Cash' },
          { name: 'Tape', quantity: 1, price: 2500, account: 'GCash' },
        ], account: 'Cash', status: 'Paid', person: 'Officer', notes: '',
      }],
    }
    async function saveWorkspace(statement, revision, cookie, file = false, status = 200) {
      const form = new FormData()
      form.set('revision', String(revision))
      form.set('statement', JSON.stringify(statement))
      if (file) form.set('receipt:' + workspaceEntryId, new Blob(['%PDF-1.4\n'], { type: 'application/pdf' }), 'paper.pdf')
      return post('statements/' + statement.id, form, cookie, status)
    }
    await call('statements', { status: 401 })
    assert.deepEqual(await read('statements', treasurer), [])
    await saveWorkspace(workspace, 0, auditor, false, 403)
    assert.equal((await saveWorkspace(workspace, 0, treasurer)).revision, 1)
    const reviewed = { ...workspace, entries: [{ ...workspace.entries[0], review: 'Verified', receiptItemIndexes: [0] }] }
    assert.equal((await saveWorkspace(reviewed, 1, auditor, true)).revision, 2)
    const freshSession = await login('treasurer')
    const [{ statement: saved, revision }] = await read('statements', freshSession)
    assert.equal(revision, 2)
    assert.equal(saved.entries[0].review, 'Verified')
    assert.deepEqual(saved.entries[0].receiptItemIndexes, [0])
    assert.equal(saved.entries[0].receipt.name, 'paper.pdf')
    assert.deepEqual(await read('receipt-metrics', freshSession), {
      enabled: true, bytesUsed: Buffer.byteLength('%PDF-1.4\n'), fileCount: 1,
      storageLimit: 200_000_000, fileLimit: 1_000_000,
    })
    const savedReceipt = 'statements/' + workspaceId + '/' + workspaceEntryId
    const search = 'statements/' + workspaceId + '/search?q='
    await call(search + 'paper', { status: 401 })
    assert.deepEqual(await read(search + 'PaPeR', freshSession), { ids: [workspaceEntryId] })
    assert.deepEqual(await read(search + 'missing-item', freshSession), { ids: [] })
    await call(savedReceipt, { status: 401 })
    assert.equal(await (await call(savedReceipt, { cookie: freshSession })).text(), '%PDF-1.4\n')
    await saveWorkspace(workspace, 1, treasurer, false, 409)
    await saveWorkspace({ ...reviewed, name: 'Unauthorized name' }, 2, auditor, false, 403)
    await saveWorkspace({ ...reviewed, entries: [{ ...reviewed.entries[0], items: [{ name: 'Changed', quantity: 1, price: 100 }] }] },
      2, treasurer, false, 403)
    await db.prepare('UPDATE statement_receipt_usage SET bytes_used = ? WHERE id = 1').bind(200_000_000).run()
    await saveWorkspace({ ...workspace, id: crypto.randomUUID() }, 0, treasurer, true, 409)
    assert.equal((await read('statements', treasurer)).length, 1)
    const deleteForm = new FormData()
    deleteForm.set('revision', '2')
    deleteForm.set('delete', 'yes')
    await post('statements/' + workspaceId, deleteForm, treasurer, 200)
    assert.deepEqual(await read('statements', treasurer), [])
    await call(savedReceipt, { cookie: treasurer, status: 404 })
    await post('logout', {}, treasurer, 200)
    await call('accounts', { cookie: treasurer, status: 401 })
    await post('password', { currentPassword: password, newPassword: randomBytes(24).toString('hex') }, auditor, 200)
    await call('accounts', { cookie: auditor, status: 401 })
  } finally {
    await worker.dispose()
  }
})
