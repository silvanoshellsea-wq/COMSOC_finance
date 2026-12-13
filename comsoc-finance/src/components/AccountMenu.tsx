import type { User } from '../lib/api'
import { ThemePicker } from './ThemePicker'
import { useRef } from 'react'
import type { ReactNode } from 'react'

export function AccountMenu({ user, logout, openSettings, openStorage }: {
  user: User; logout: ReactNode; openSettings: () => void; openStorage: () => void
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  const close = () => { if (menu.current) menu.current.open = false }
  return <details ref={menu} className="demo-account" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) close()
  }} onKeyDown={(event) => {
    if (event.key === 'Escape' && menu.current?.open) { close(); menu.current.querySelector('summary')?.focus() }
  }}>
    <summary aria-label={'Account menu, signed in as ' + user.display_name}>
      <span className="demo-avatar" aria-hidden="true">{user.display_name.trim().slice(0, 1).toUpperCase() || '?'}</span>
      <span className="demo-account-name">{user.display_name}</span>
    </summary>
    <div className="demo-account-menu">
      <p><strong>{user.display_name}</strong><span>{user.role === 'treasurer' ? 'Treasurer' : 'Auditor'}</span></p>
      <ThemePicker />
      <button type="button" onClick={() => { close(); openSettings() }}>Account settings</button>
      <button type="button" onClick={() => { close(); openStorage() }}>Receipt storage</button>
      {logout}
    </div>
  </details>
}
