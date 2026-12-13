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

test('saved statements enforce roles, receipts, audit history and storage limits', async () => {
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

    async function call(route, { data, cookie, status = 200, origin = 'http://localhost', ip = '' } = {}) {
      const headers = { Origin: origin }
      if (ip) headers['CF-Connecting-IP'] = ip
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

    await call('statements', { status: 401 })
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
    await call('statements/' + crypto.randomUUID(), { data: new FormData(), cookie: treasurer, origin: 'https://other.invalid', status: 403 })

    for (let attempt = 0; attempt < 11; attempt++) {
      await call('login', { data: { username: 'treasurer', password: 'wrong password!' }, ip: '203.0.113.9', status: attempt < 10 ? 401 : 429 })
    }
    await call('login', { data: { username: 'treasurer', password }, ip: '203.0.113.9', status: 429 })
    const remembered = await call('login', { data: { username: 'treasurer', password, remember: 'on' }, ip: '198.51.100.4' })
    assert.match(remembered.headers.get('Set-Cookie'), /Max-Age=2592000/)
    const day = '2026-11-23'

    const workspaceId = crypto.randomUUID()
    const workspaceEntryId = crypto.randomUUID()
    const receiptId = crypto.randomUUID()
    const eventId = crypto.randomUUID()
    const planId = crypto.randomUUID()
    const workspace = {
      id: workspaceId, name: 'Saved statement', year: '2026–2027', description: '', archived: false,
      opening: { Cash: 100000, GCash: 0 },
      events: [{ id: eventId, name: 'Paskuhan', budget: 100000, categories: ['Decorations'],
        plans: [{ id: planId, category: 'Decorations', name: 'Decorations', quantity: 1, price: 50000, cancelled: false }] }],
      entries: [{
        id: workspaceEntryId, day, eventId, category: 'Decorations', kind: 'Expense', items: [
          { name: 'Paper', quantity: 1, price: 5000, account: 'Cash' },
          { name: 'Tape', quantity: 1, price: 2500, account: 'GCash' },
        ], account: 'Cash', status: 'Paid', person: 'Officer', notes: '',
      }],
    }
    async function saveWorkspace(statement, revision, cookie, files = [], status = 200) {
      const form = new FormData()
      form.set('revision', String(revision))
      form.set('statement', JSON.stringify(statement))
      for (const [entry, receipt] of files) {
        form.set('receipt:' + entry + ':' + receipt, new Blob(['%PDF-1.4\n'], { type: 'application/pdf' }), 'paper.pdf')
      }
      return post('statements/' + statement.id, form, cookie, status)
    }
    const entryWith = (statement, patch) => ({ ...statement, entries: [{ ...statement.entries[0], ...patch }, ...statement.entries.slice(1)] })
    await call('statements', { status: 401 })
    assert.deepEqual(await read('statements', treasurer), [])
    assert.equal((await saveWorkspace(workspace, 0, treasurer)).revision, 1)
    const [{ statement: created }] = await read('statements', treasurer)
    assert.equal(created.entries[0].createdBy, 'treasurer')

    // Treasurer cannot verify; the Auditor can verify the Treasurer's entry and add two receipts at once.
    await saveWorkspace(entryWith(created, { review: 'Verified' }), 1, treasurer, [], 403)
    const secondReceipt = crypto.randomUUID()
    const history = [{ id: 'h1', at: new Date().toISOString(), detail: 'Auditor: Verified' }]
    const reviewed = entryWith(created, { review: 'Verified', history,
      receipts: [{ id: receiptId, items: [0] }, { id: secondReceipt, items: [0, 1] }] })
    assert.equal((await saveWorkspace(reviewed, 1, auditor, [[workspaceEntryId, receiptId], [workspaceEntryId, secondReceipt]])).revision, 2)
    const freshSession = await login('treasurer')
    const [{ statement: saved, revision }] = await read('statements', freshSession)
    assert.equal(revision, 2)
    assert.equal(saved.entries[0].review, 'Verified')
    assert.deepEqual(saved.entries[0].receipts.map(({ name, items }) => [name, items]), [['paper.pdf', [0]], ['paper.pdf', [0, 1]]])
    assert.deepEqual(await read('receipt-metrics', freshSession), {
      enabled: true, bytesUsed: 2 * Buffer.byteLength('%PDF-1.4\n'), fileCount: 2,
      storageLimit: 200_000_000, fileLimit: 1_000_000,
    })
    const savedReceipt = 'statements/' + workspaceId + '/' + workspaceEntryId + '/' + receiptId
    const search = 'statements/' + workspaceId + '/search?q='
    await call(search + 'paper', { status: 401 })
    assert.deepEqual(await read(search + 'PaPeR', freshSession), { ids: [workspaceEntryId] })
    assert.deepEqual(await read(search + 'missing-item', freshSession), { ids: [] })
    await call(savedReceipt, { status: 401 })
    assert.equal(await (await call(savedReceipt, { cookie: freshSession })).text(), '%PDF-1.4\n')
    await saveWorkspace(workspace, 1, treasurer, [], 409)

    // Posted amounts, audit history and cash counts cannot be rewritten.
    await saveWorkspace(entryWith(saved, { items: saved.entries[0].items.map((item) => ({ ...item, price: 100 })) }), 2, treasurer, [], 403)
    await saveWorkspace(entryWith(saved, { history: [] }), 2, auditor, [], 403)
    // Linking an item to an allotted item is allowed after posting.
    const linked = entryWith(saved, { items: saved.entries[0].items.map((item) => ({ ...item, planId })) })
    assert.equal((await saveWorkspace(linked, 2, treasurer)).revision, 3)
    const counted = { ...linked, counts: [{ id: crypto.randomUUID(), account: 'Cash', day, expected: 95000, actual: 94000, notes: 'Short' }] }
    assert.equal((await saveWorkspace(counted, 3, treasurer)).revision, 4)
    await saveWorkspace({ ...counted, counts: [] }, 4, treasurer, [], 403)

    // The Auditor can record entries now, but cannot verify their own.
    const own = { ...workspace.entries[0], id: crypto.randomUUID(), eventId: '', category: '', review: undefined }
    const withOwn = { ...counted, entries: [...counted.entries, own] }
    assert.equal((await saveWorkspace(withOwn, 4, auditor)).revision, 5)
    const [{ statement: latest }] = await read('statements', auditor)
    assert.equal(latest.entries[1].createdBy, 'auditor')
    await saveWorkspace({ ...latest, entries: [latest.entries[0], { ...latest.entries[1], review: 'Verified' }] }, 5, auditor, [], 403)

    await db.prepare('UPDATE statement_receipt_usage SET bytes_used = ? WHERE id = 1').bind(200_000_000).run()
    const quotaId = crypto.randomUUID()
    await saveWorkspace({ ...entryWith(workspace, { receipts: [{ id: receiptId, items: [0] }] }), id: quotaId }, 0, treasurer,
      [[workspaceEntryId, receiptId]], 409)
    assert.equal((await read('statements', treasurer)).length, 1)
    const deleteForm = new FormData()
    deleteForm.set('revision', '5')
    deleteForm.set('delete', 'yes')
    await post('statements/' + workspaceId, deleteForm, auditor, 200)
    assert.deepEqual(await read('statements', treasurer), [])
    await call(savedReceipt, { cookie: treasurer, status: 404 })
    assert.equal((await read('receipt-metrics', treasurer)).fileCount, 0)
    await post('logout', {}, treasurer, 200)
    await call('statements', { cookie: treasurer, status: 401 })
    await post('password', { currentPassword: password, newPassword: randomBytes(24).toString('hex') }, auditor, 200)
    await call('statements', { cookie: auditor, status: 401 })
  } finally {
    await worker.dispose()
  }
})
