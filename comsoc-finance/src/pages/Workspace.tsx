import '../styles/workspace.css'
import { AccountMenu } from '../components/AccountMenu'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { RecordForm } from '../components/RecordForm'
import { passwordFields } from '../lib/api'
import type { User } from '../lib/api'
import { money } from '../lib/format'
import { databaseReceiptLimit, localReceiptLimit } from '../lib/receiptImage'
import { accounts, finance, stampCreator } from '../lib/statementModel'
import type { Change } from '../lib/statementModel'
import { useStatements } from '../lib/useStatements'
import { Allocation } from './Allocation'
import { Cash } from './Cash'
import { Dashboard } from './Dashboard'
import { Ledger } from './Ledger'
import { Receipts } from './Receipts'
import { Reconciliation } from './Reconciliation'
import { Reports, exportStatement } from './Reports'
import { ReceiptStorage } from './Storage'
import { Workspaces } from './Workspaces'
import { useEffect, useState } from 'react'

const pages = ['Dashboard', 'General Ledger', 'Final Allocation', 'Cash & GCash', 'Receipts', 'Reports'] as const

type Page = typeof pages[number] | 'Financial Workspaces'

export function Workspace({ user, onLogout, receiptUploads, databaseReceipts, browserPasswordDerivation, reloadSession }: {
  user: User; onLogout: () => Promise<void>; receiptUploads: boolean; databaseReceipts: boolean
  browserPasswordDerivation: string | null; reloadSession: () => Promise<void>
}) {
  const { statements, change: updateStatement, loading, pending, error: storageError, reload } = useStatements()
  const [selected, select] = useState('')
  const [page, go] = useState<Page>('Dashboard')
  const [logoutError, setLogoutError] = useState('')
  const [eventId, setEventId] = useState('')
  const [entryId, setEntryId] = useState('')
  const [ledgerEvent, setLedgerEvent] = useState('')
  const [accountSettings, setAccountSettings] = useState(false)
  const [storageOpen, setStorageOpen] = useState(false)
  const [more, setMore] = useState(false)
  // Changes when the phone's + button asks the Ledger to open Add transaction.
  const [quickAdd, setQuickAdd] = useState(0)
  const statement = statements.find(({ id }) => id === selected)
  const ready = !loading && !storageError
  const editable = ready && !statement?.archived
  const change: Change = (update) => updateStatement(selected, (current) => current && stampCreator(update(current), current, user.id))
  useEffect(() => {
    if (!pending && !storageError) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [pending, storageError])
  const selectStatement = (id: string) => {
    select(id)
    setEventId('')
    setEntryId('')
    setLedgerEvent('')
  }
  const navigate = (next: Page) => {
    go(next)
    if (next === 'Financial Workspaces') select('')
    setQuickAdd(0)
    setEventId('')
    setEntryId('')
    setLedgerEvent('')
    window.scrollTo(0, 0)
  }

  const logout = <><button disabled={Boolean(pending || storageError)} onClick={() => {
    setLogoutError('')
    void onLogout().catch((error: unknown) => setLogoutError(error instanceof Error ? error.message : 'Could not sign out.'))
  }}>Sign out</button>{logoutError && <p className="demo-error" role="alert">{logoutError}</p>}</>
  const status = <>{pending > 0 && <p role="status" className="demo-notice">Saving changes…</p>}
    {storageError && <div className="demo-panel mb-4">
      <p className="demo-error" role="alert">{storageError} {statements.length > 0 ? 'Unsaved changes may appear on this screen.' : ''}</p>
      <button className="demo-link" disabled={Boolean(pending)} onClick={() => void reload()}>Reload saved statements</button>
    </div>}</>

  const account = <AccountMenu user={user} logout={logout} openSettings={() => setAccountSettings(true)} openStorage={() => setStorageOpen(true)} />
  const storage = storageOpen && <Dialog title="Receipt storage" close={() => setStorageOpen(false)}>{() => <ReceiptStorage />}</Dialog>
  const settings = accountSettings && <Dialog title="Account settings" close={() => setAccountSettings(false)}>{() => <div className="grid gap-3">
    <RecordForm key={user.display_name} title="Profile" resource="profile" label="Save profile"
      fields={[{ key: 'displayName', label: 'Display name', defaultValue: user.display_name, autoComplete: 'name' }]}
      onSaved={() => { void reloadSession() }} />
    <RecordForm title="Change password" resource="password" label="Change password and sign out"
      prepare={(data) => passwordFields(data, browserPasswordDerivation, { currentPassword: user.username, newPassword: user.username })}
      fields={[
        { key: 'currentPassword', label: 'Current password', type: 'password', autoComplete: 'current-password' },
        { key: 'newPassword', label: 'New password (at least 12 characters)', type: 'password', autoComplete: 'new-password' },
      ]} onSaved={() => { void reloadSession() }} />
    </div>
  }</Dialog>

  if (!statement) return <div className="statement-demo demo-chooser">
    <header className="demo-band">
      <div className="demo-band-top">
        <span className="demo-band-home"><span className="demo-brand-mark" aria-hidden="true">C</span>COMSOC Finance</span>
        {account}
      </div>
    </header>
    <main className="demo-chooser-content">
      {status}
      {loading && <p role="status">Loading saved statements…</p>}
      <Workspaces statements={statements}
        change={(id, update) => updateStatement(id, (current) => current && update(current))}
        edit={ready} open={(id) => { selectStatement(id); navigate('Dashboard') }}
        create={(row) => updateStatement(row.id, () => row)}
        remove={(id) => updateStatement(id, () => undefined)} />
    </main>
    {settings}
    {storage}
  </div>

  const balances = finance(statement).balances
  // What the floating + does on each page; pages without one add action get no button.
  const fabLabel = { Dashboard: 'Add transaction', 'General Ledger': 'Add transaction', 'Cash & GCash': 'Add funds or adjust balance',
    'Final Allocation': eventId ? 'Add allotted item' : 'Add event' }[page as string]
  const pageButton = (name: Page, className?: string) => <button key={name} type="button" className={className}
    aria-label={tabLabels[name] ?? name} data-label={tabLabels[name] ?? name} aria-current={page === name ? 'page' : undefined}
    onClick={() => { setMore(false); navigate(name) }}>
    <Icon name={name} /><span>{tabLabels[name] ?? name}</span>
  </button>
  return <div className="statement-demo demo-shell">
    <nav className="demo-rail" aria-label="Statement pages">
      <button type="button" className="demo-rail-home" aria-label="All statements" data-label="All statements"
        onClick={() => navigate('Financial Workspaces')}><span className="demo-brand-mark" aria-hidden="true">C</span></button>
      {pages.map((name) => pageButton(name))}
    </nav>
    <div className="demo-main">
    <header className="demo-band">
      <div className="demo-band-top">
        <button type="button" className="demo-band-home" onClick={() => navigate('Financial Workspaces')}>
          <span className="demo-brand-mark" aria-hidden="true">C</span><span aria-hidden="true">←</span> All statements
        </button>
        {account}
      </div>
      <div className="demo-band-main">
        <div className="demo-band-title">
          <h1>{statement.name}</h1>
          <p>{statement.year}{statement.archived && <span className="demo-band-flag">Archived</span>}</p>
        </div>
        <dl className="demo-band-balances">
          {accounts.map((name) => <div key={name}><dt>{name}</dt><dd>{money(balances[name])}</dd></div>)}
        </dl>
      </div>
    </header>
    <main className="demo-content">
      <h2 className="sr-only">{page}</h2>
      {status}
      {statement.archived && <p className="demo-notice">This statement is archived. Reopen it from All statements to make changes.</p>}
      <div key={page} className="demo-page-content">
      {page === 'General Ledger' && <Ledger key={[selected, user.role, ledgerEvent, entryId, quickAdd].join(':')} statement={statement} change={change}
        edit={editable} user={user} receiptUploads={receiptUploads}
        saving={Boolean(pending)}
        receiptLimit={databaseReceipts ? databaseReceiptLimit : localReceiptLimit}
        initial={entryId} eventFilter={ledgerEvent} startAdding={quickAdd > 0} />}
      {page === 'Final Allocation' && <Allocation key={selected + ':' + quickAdd} startAdding={quickAdd > 0} statement={statement} change={change}
        edit={editable} eventId={eventId} openEvent={(id) => { setEventId(id); window.scrollTo(0, 0) }}
        openLedger={(event, entry) => { navigate('General Ledger'); setLedgerEvent(event); setEntryId(entry ?? '') }} />}
      {page === 'Dashboard' && <Dashboard statement={statement} openLedger={() => navigate('General Ledger')}
        openAllocation={() => navigate('Final Allocation')} />}
      {page === 'Cash & GCash' && <Cash key={quickAdd} startAdding={quickAdd > 0} statement={statement} change={change} edit={editable} recordedBy={user.display_name}
        openEntry={(id) => { navigate('General Ledger'); setEntryId(id) }} />}
      {page === 'Cash & GCash' && <section className="demo-section">
        <h2>Cash counts</h2>
        <p className="demo-notice">Record what you physically counted. The difference is shown; the ledger is not changed.</p>
        <Reconciliation key={selected} statement={statement} change={change} edit={editable} />
      </section>}
      {page === 'Receipts' && (receiptUploads
        ? <Receipts statement={statement} openEntry={(id) => { navigate('General Ledger'); setEntryId(id) }} />
        : <p className="demo-panel">Receipt uploads are disabled on this hosted installation.</p>)}
      {page === 'Reports' && <Reports statement={statement} download={() => exportStatement(statement)}
        openEvent={(id) => { navigate('Final Allocation'); setEventId(id) }} />}
      </div>
    </main>
    </div>
    {editable && !more && fabLabel && <button type="button" className="demo-fab" aria-label={fabLabel} title={fabLabel} onClick={() => {
      if (page === 'Dashboard') navigate('General Ledger')
      setQuickAdd(Date.now())
    }}><Icon name="Add" /></button>}
    {more && <button type="button" className="demo-more-backdrop" tabIndex={-1} aria-label="Close more pages" onClick={() => setMore(false)} />}
    <nav className="demo-bottom" aria-label="Statement pages">
      {phonePages.map((name) => pageButton(name))}
      <button type="button" aria-expanded={more} aria-controls="demo-more-pages" aria-label="More pages"
        className={morePages.includes(page as typeof morePages[number]) ? 'is-current' : undefined} onClick={() => setMore(!more)}>
        <Icon name="More" /><span>More</span>
      </button>
      {more && <div id="demo-more-pages" className="demo-more" onKeyDown={(event) => { if (event.key === 'Escape') setMore(false) }}>
        {morePages.map((name) => pageButton(name))}
      </div>}
    </nav>
    {settings}
    {storage}
  </div>
}

const tabLabels: Partial<Record<Page, string>> = { 'General Ledger': 'Ledger', 'Final Allocation': 'Allocation', 'Cash & GCash': 'Cash' }

const phonePages = ['Dashboard', 'General Ledger', 'Final Allocation', 'Cash & GCash'] as const

const morePages = ['Receipts', 'Reports'] as const
