import { RecordForm } from './components/RecordForm'
import { ThemePicker } from './components/ThemePicker'
import { api, passwordFields } from './lib/api'
import type { Session } from './lib/api'
import { Workspace } from './pages/Workspace'
import { useEffect, useState } from 'react'

export function App() {
  const [session, setSession] = useState<Session>()
  const [error, setError] = useState('')

  async function reload() {
    try {
      setSession(await api<Session>('session'))
      setError('')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not connect.')
    }
  }

  useEffect(() => { void reload() }, [])

  if (session?.user) {
    return <Workspace user={session.user} receiptUploads={session.receiptUploads} databaseReceipts={session.databaseReceipts}
      browserPasswordDerivation={session.browserPasswordDerivation} reloadSession={reload}
      onLogout={async () => { await api('logout', {}); await reload() }} />
  }

  return (
    <main className="mx-auto grid max-w-2xl gap-4 p-4 sm:p-8">
      <div className="justify-self-end"><ThemePicker /></div>
      <header className="page-heading">
        <h1>COMSOC Finance</h1>
        <p>{session?.setupRequired ? 'Create the initial Treasurer and Auditor accounts.' : 'Sign in to the financial workspace.'}</p>
      </header>
      {error && <div className="panel"><p role="alert">{error}</p>
        <button className="action" onClick={() => void reload()}>Retry</button></div>}
      {session?.setupRequired ? (
        <RecordForm key="setup" title="Initial account setup" resource="setup" label="Create accounts" onSaved={() => void reload()}
          prepare={(data) => passwordFields(data, session.browserPasswordDerivation, { treasurerPassword: 'treasurer', auditorPassword: 'auditor' })} fields={[
          { key: 'key', label: 'Setup key', type: 'password' },
          { key: 'treasurerPassword', label: 'Treasurer password (at least 12 characters)', type: 'password' },
          { key: 'auditorPassword', label: 'Auditor password (at least 12 characters)', type: 'password' },
        ]}>
          <p className="sm:col-span-2">
            {!session.browserPasswordDerivation ? <>In VS Code, open <code>comsoc-finance/.dev.vars</code> and copy the value after <code>SETUP_KEY=</code>. </> :
              'Enter the setup key configured for this hosted installation. '}
            Choose a new password for each account.
          </p>
        </RecordForm>
      ) : session ? (
        <RecordForm key="login" title="Sign in" resource="login" label="Sign in"
          prepare={(data) => {
            // The server lowercases usernames, and the browser-side derivation must use the same spelling.
            data.set('username', String(data.get('username') ?? '').trim().toLowerCase())
            return passwordFields(data, session.browserPasswordDerivation, { password: String(data.get('username')) })
          }} onSaved={() => {
          window.history.replaceState(null, '', '/')
          void reload()
        }} fields={[
          { key: 'username', label: 'Username (treasurer or auditor)', autoComplete: 'username' },
          { key: 'password', label: 'Password', type: 'password', autoComplete: 'current-password' },
        ]}>
          <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" name="remember" /> Keep me signed in for 30 days</label>
        </RecordForm>
      ) : !error && <p role="status">Connecting to the local application…</p>}
    </main>
  )
}
